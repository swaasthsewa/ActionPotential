// CR-02 W3-C8 against a real Postgres (CR2-R34.1, CR2-R36.2, CR2-P8 examples; CR1-R50.1, CR-S05):
//   - ensurePublicPerson (the booth form's and the card's person): no match makes a person with both details; a match on an
//     email or a phone makes a new person with only the free details, a pending_match fact and an open review item, and the
//     existing person keeps every identity, their organisation and their status, whether active, withdrawn or under 18; a person
//     who was erased and comes back is a new person and stays erased; a person in another workspace is never matched;
//   - the handshake answer: the capture's person takes only details no one holds, a held detail makes a pending match, and a
//     capture person who withdrew, was merged away or is under 18 does not take the answer at all;
//   - the decision on /review, both answers audited: Keep changes nobody; Same person merges (undoable), makes a withdrawn person
//     active only through the visitor's own live answer (audited as person.status_change via review_match), never for a card,
//     and is refused for someone under 18; a match whose existing person was merged away since is decided against the survivor;
//   - concurrency with the review-identity lock (W3-L2, hashtextextended): a decision and a booth form both wait while the lock
//     is held, then run one after the other; two decisions at once give one "done" and one "decided".
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied). Synthetic data only: example.com and +91 99999 0xxxx.
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { attachHandshakeDetails, ensurePublicPerson, handshakeTargetOpen, lockReviewIdentity, reviewIdentityKey } from "../../src/modules/identity/pending-match-pg.ts";
import { PENDING_FACT_KIND, PENDING_REVIEW_REF } from "../../src/modules/identity/pending-match.ts";
import { createPgReviewActionStore } from "../../src/views/review-actions-store.ts";
import { countReviewWaiting, loadPendingMatches } from "../../src/views/review-store.ts";
import { unstitchMerge } from "../../src/views/unstitch-store.ts";
import { openPool, skip, type Pool, type Row } from "./pg-helpers.ts";
import { newTrustWorkspace, openAppPool, reservedPhone, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

type S = ReturnType<typeof trustServices>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const q = (client: TxClient, ws: string, sql: string, params: unknown[] = []): Promise<Row[]> => withWorkspace(client, ws, async (tx) => rowsOf(await tx.query(sql, [ws, ...params])));
let n = 5200;
const phone = (): string => reservedPhone(n++);
const email = (tag: string): string => `${tag}.${n++}@example.com`;

/** A person made outside these paths, holding the given details. */
async function person(s: S, w: Workspace, o: { name: string; email?: string; phone?: string; status?: "active" | "withdrawn"; minor?: boolean; org?: string }): Promise<string> {
  const id = randomUUID();
  await withWorkspace(s.client, w.ws, async (tx) => {
    let org: string | null = null;
    if (o.org) org = String(rowsOf(await tx.query("INSERT INTO organisations (workspace_id, name) VALUES ($1::uuid, $2) RETURNING id", [w.ws, o.org]))[0]?.id);
    await tx.query("INSERT INTO people (id, workspace_id, display_name, status, minor_flag, organisation_id) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid)", [id, w.ws, o.name, o.status ?? "active", o.minor === true, org]);
    if (o.email) await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [w.ws, id, o.email]);
    if (o.phone) await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'phone', $3)", [w.ws, id, o.phone]);
  });
  return id;
}

/** Everything a public path must not change about a person: identities, status, organisation. */
const stateOf = async (s: S, w: Workspace, id: string): Promise<string> =>
  JSON.stringify(
    await q(
      s.client,
      w.ws,
      "SELECT p.status, p.organisation_id, p.minor_flag, coalesce((SELECT array_agg(i.kind || ':' || i.value_normalised ORDER BY i.kind, i.value_normalised) FROM identities i WHERE i.person_id = p.id), '{}') AS ids FROM people p WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid",
      [id],
    ),
  );
const kindsOf = async (s: S, w: Workspace, id: string): Promise<string[]> => (await q(s.client, w.ws, "SELECT kind FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY kind", [id])).map((r) => String(r.kind));
const mergeCount = async (s: S, w: Workspace): Promise<number> => Number((await q(s.client, w.ws, "SELECT count(*)::int AS n FROM merges WHERE workspace_id = $1::uuid"))[0]?.n);
const itemOf = async (s: S, w: Workspace, personId: string): Promise<Row[]> =>
  q(s.client, w.ws, "SELECT ri.id, ri.resolution, ri.reason, ri.detail, f.value ->> 'matchedPersonId' AS matched, f.value ->> 'via' AS via FROM review_items ri JOIN facts f ON f.id = ri.fact_id WHERE ri.workspace_id = $1::uuid AND ri.source_ref = $2 ORDER BY ri.created_at", [`${PENDING_REVIEW_REF}:${personId}`]);
const audits = async (s: S, w: Workspace, action: string, entityId: string): Promise<Row[]> => q(s.client, w.ws, "SELECT actor, before, after FROM audit_log WHERE workspace_id = $1::uuid AND action = $2 AND entity_id = $3 ORDER BY created_at, id", [action, entityId]);
const form = (s: S, w: Workspace, p: { name: string; email?: string; phone?: string; organisation?: string }) =>
  ensurePublicPerson(s.client, w.ws, { name: p.name, organisation: p.organisation ?? null, email: p.email ?? null, phone: p.phone ?? null }, { via: "visitor_form", ctx: w.ctx });
const card = (s: S, w: Workspace, p: { name: string; email?: string; phone?: string }) =>
  ensurePublicPerson(s.client, w.ws, { name: p.name, organisation: null, email: p.email ?? null, phone: p.phone ?? null }, { via: "card_capture", actor: w.staff, ctx: w.ctx, consentMethod: "card_given" });
const selfQr = (s: S, w: Workspace, personId: string, mail: string) =>
  s.recorder.recordSelfQr({ personId, noticeVersion: "v1", personal: { name: "Visitor", email: mail }, ticks: [{ purpose: "follow_up", channel: "email" }], evidenceRef: `event:${randomUUID()};form:${randomUUID()}` }, w.ctx);

async function withApp(fn: (s: S) => Promise<void>): Promise<void> {
  const pool = await openAppPool(8);
  try {
    await fn(trustServices(pool));
  } finally {
    await pool.end();
  }
}

test("a booth form with no match makes the person as before; a match makes a new person and a pending match, the existing one untouched", { skip }, async () => {
  await withApp(async (s) => {
    const w = await newTrustWorkspace(s.client, { name: "w3c8-form" });
    const fresh = await form(s, w, { name: "Fresh Visitor", email: email("fresh"), phone: phone(), organisation: "Fresh Traders" });
    assert.deepEqual([fresh.pending, fresh.matchedPersonId, fresh.reviewItemId], [false, null, null]);
    assert.deepEqual(await kindsOf(s, w, fresh.personId), ["email", "phone"]);
    const [made] = await audits(s, w, "person.create_from_visitor_form", fresh.personId);
    assert.equal(made?.actor, `person:${fresh.personId}`);
    assert.deepEqual((made?.after as Row).identities, ["email", "phone"]);

    const mail = email("held");
    const existing = await person(s, w, { name: "Asha Existing", email: mail, org: "Rao Traders" });
    const before = await stateOf(s, w, existing);
    const waiting = await countReviewWaiting(s.client, w.ws);
    const newPhone = phone();
    const r = await form(s, w, { name: "Asha Visitor", email: mail.toLowerCase(), phone: newPhone, organisation: "Someone Else Ltd" });
    assert.notEqual(r.personId, existing);
    assert.deepEqual([r.pending, r.matchedPersonId], [true, existing]);
    assert.equal(await stateOf(s, w, existing), before, "no identity, organisation or status change on the existing person");
    assert.deepEqual(await kindsOf(s, w, r.personId), ["phone"], "the held email stays with its holder");
    assert.equal(await mergeCount(s, w), 0, "never an automatic merge");
    const items = await itemOf(s, w, r.personId);
    assert.deepEqual(items.map((i) => [i.id, i.reason, i.resolution, i.matched, i.via]), [[r.reviewItemId, "possible_duplicate", null, existing, "visitor_form"]]);
    assert.equal(items[0]?.detail, "Sent the booth form with details that someone already in your people has.");
    const [audit] = await audits(s, w, "person.create_from_visitor_form", r.personId);
    assert.deepEqual([(audit?.after as Row).possible_match, (audit?.after as Row).match_kinds, (audit?.after as Row).review_item], [existing, ["email"], r.reviewItemId]);
    assert.ok(!JSON.stringify(audit).includes(mail) && !JSON.stringify(audit).includes(newPhone), "ids and kinds only");
    const listed = (await loadPendingMatches(s.client, w.ws)).find((m) => m.itemId === r.reviewItemId);
    assert.deepEqual([listed?.via, listed?.added.id, listed?.existing.id, listed?.kinds, listed?.selfConsent], ["visitor_form", r.personId, existing, ["email"], false]);
    assert.equal(await countReviewWaiting(s.client, w.ws), waiting + 1, "Today's review count includes it");

    // A card with the same phone the visitor now holds: a pending match against the visitor, the visitor untouched.
    const visitorBefore = await stateOf(s, w, r.personId);
    const c = await card(s, w, { name: "Asha Card", phone: newPhone, email: email("card") });
    assert.deepEqual([c.pending, c.matchedPersonId], [true, r.personId]);
    assert.equal(await stateOf(s, w, r.personId), visitorBefore);
    assert.deepEqual(await kindsOf(s, w, c.personId), ["email"]);
    const [cardAudit] = await audits(s, w, "person.create_from_card", c.personId);
    assert.equal(cardAudit?.actor, w.staff);
    assert.deepEqual((await itemOf(s, w, c.personId)).map((i) => i.via), ["card_capture"]);
  });
});

test("withdrawn, under 18, erased-then-returning and another workspace: nobody is re-activated, merged or reached", { skip }, async () => {
  await withApp(async (s) => {
    const w = await newTrustWorkspace(s.client, { name: "w3c8-edges" });
    // Withdrawn: still holds their details; the form makes a new person and the existing one stays withdrawn.
    const ph = phone();
    const gone = await person(s, w, { name: "Kavita Withdrawn", phone: ph, status: "withdrawn" });
    const goneBefore = await stateOf(s, w, gone);
    const back = await form(s, w, { name: "Kavita Again", phone: ph });
    assert.deepEqual([back.pending, back.matchedPersonId], [true, gone]);
    assert.equal(await stateOf(s, w, gone), goneBefore, "not re-activated");
    assert.deepEqual(await kindsOf(s, w, back.personId), []);
    assert.deepEqual(await audits(s, w, "person.status_change", gone), []);

    // Under 18 (flagged after their phone was stored): a pending match, nothing added to them.
    const mph = phone();
    const minor = await person(s, w, { name: "Young Student", phone: mph, minor: true });
    const minorBefore = await stateOf(s, w, minor);
    const m = await form(s, w, { name: "Young Student", phone: mph, email: email("parentish") });
    assert.deepEqual([m.pending, m.matchedPersonId], [true, minor]);
    assert.equal(await stateOf(s, w, minor), minorBefore);

    // Erased, then the same email comes back: erasure deleted their details, so it is a new person and they stay erased.
    const em = email("erased");
    const erased = await person(s, w, { name: "Erased Person", email: em });
    await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, erased, w.owner);
    const erasedBefore = await stateOf(s, w, erased);
    assert.match(erasedBefore, /"status":"erased"/);
    const again = await form(s, w, { name: "Returning Visitor", email: em });
    assert.deepEqual([again.pending, again.matchedPersonId], [false, null]);
    assert.equal(await stateOf(s, w, erased), erasedBefore, "an erased person is never revived");
    assert.deepEqual(await kindsOf(s, w, again.personId), ["email"]);

    // Another workspace: the same email there is not this workspace's person.
    const other = await newTrustWorkspace(s.client, { name: "w3c8-other" });
    const shared = email("shared");
    const theirs = await person(s, other, { name: "Other Workspace Person", email: shared });
    const theirsBefore = await stateOf(s, other, theirs);
    const mine = await form(s, w, { name: "Mine", email: shared });
    assert.deepEqual([mine.pending, mine.matchedPersonId], [false, null]);
    assert.equal(await stateOf(s, other, theirs), theirsBefore);
    assert.deepEqual(await q(s.client, other.ws, "SELECT id FROM review_items WHERE workspace_id = $1::uuid"), []);
    assert.equal(await mergeCount(s, w), 0);
    assert.equal(await mergeCount(s, other), 0);
    await assert.rejects(ensurePublicPerson(s.client, w.ws, { name: "X", organisation: null, email: null, phone: phone() }, { via: "visitor_form", ctx: other.ctx }), /different workspaces/);
  });
});

test("the handshake answer: the capture's person takes free details only; a held detail waits on review; a withdrawn, merged or minor person takes nothing", { skip }, async () => {
  await withApp(async (s) => {
    const w = await newTrustWorkspace(s.client, { name: "w3c8-handshake" });
    const cardMail = email("cardholder");
    const captured = await person(s, w, { name: "Card Holder", email: cardMail });
    const heldMail = email("someone");
    const holder = await person(s, w, { name: "Someone Else", email: heldMail, status: "withdrawn" });
    const holderBefore = await stateOf(s, w, holder);
    assert.equal(await handshakeTargetOpen(s.client, w.ws, captured), true);
    const newPhone = phone();
    const r = await withWorkspace(s.client, w.ws, () => attachHandshakeDetails(s.client, w.ws, captured, { email: heldMail, phone: newPhone }, { ctx: w.ctx }));
    assert.deepEqual([r.added, r.matchedPersonId], [["phone"], holder]);
    assert.deepEqual(await kindsOf(s, w, captured), ["email", "phone"]);
    assert.equal(await stateOf(s, w, holder), holderBefore, "the holder keeps their email and stays withdrawn");
    const items = await itemOf(s, w, captured);
    assert.deepEqual(items.map((i) => [i.id, i.matched, i.via]), [[r.reviewItemId, holder, "handshake"]]);
    // The same answer again asks nothing new.
    const twice = await attachHandshakeDetails(s.client, w.ws, captured, { email: heldMail, phone: newPhone }, { ctx: w.ctx });
    assert.deepEqual([twice.added, twice.reviewItemId], [[], r.reviewItemId]);
    assert.equal((await itemOf(s, w, captured)).length, 1);
    assert.equal((await audits(s, w, "person.handshake_details", captured)).length, 2);
    // Withdrawn, merged away, under 18, erased: the answer goes to the plain booth form instead.
    const withdrawn = await person(s, w, { name: "Withdrew", status: "withdrawn" });
    const minor = await person(s, w, { name: "Minor", minor: true });
    assert.equal(await handshakeTargetOpen(s.client, w.ws, withdrawn), false);
    assert.equal(await handshakeTargetOpen(s.client, w.ws, minor), false);
    assert.equal(await handshakeTargetOpen(s.client, w.ws, randomUUID()), false);
    const review = createPgReviewActionStore(s.client);
    const lead = await form(s, w, { name: "Merged Away", email: cardMail });
    assert.equal(await review.sameMatch(String(lead.reviewItemId), w.owner, w.ctx), "done");
    assert.equal(await handshakeTargetOpen(s.client, w.ws, lead.personId), false, "merged into someone else");
  });
});

test("the decision on /review: Keep changes nobody; Same person merges and makes a withdrawn person active only through their own answer; both audited", { skip }, async () => {
  await withApp(async (s) => {
    const w = await newTrustWorkspace(s.client, { name: "w3c8-decide" });
    const review = createPgReviewActionStore(s.client);

    // Keep: a withdrawn person and a visitor with their own answer. Nothing changes; the visitor keeps their receipt.
    const m1 = email("keep");
    const x1 = await person(s, w, { name: "Keep Withdrawn", email: m1, status: "withdrawn" });
    const x1Before = await stateOf(s, w, x1);
    const n1 = await form(s, w, { name: "Keep Visitor", email: m1, phone: phone() });
    await selfQr(s, w, n1.personId, m1);
    assert.equal((await loadPendingMatches(s.client, w.ws)).find((m) => m.itemId === n1.reviewItemId)?.selfConsent, true);
    assert.equal(await review.keepMatch(String(n1.reviewItemId), w.owner, w.ctx), "done");
    assert.equal(await review.keepMatch(String(n1.reviewItemId), w.owner, w.ctx), "decided");
    assert.equal(await review.sameMatch(String(n1.reviewItemId), w.owner, w.ctx), "decided");
    assert.equal(await stateOf(s, w, x1), x1Before);
    assert.equal(await mergeCount(s, w), 0);
    assert.equal((await s.consent.receiptsForPerson(w.ws, n1.personId)).length, 1);
    const [kept] = await audits(s, w, "review.keep_apart", n1.personId);
    assert.deepEqual([kept?.actor, (kept?.after as Row).decision, (kept?.after as Row).existing, (kept?.after as Row).via], [w.owner, "kept", x1, "visitor_form"]);
    assert.equal((await itemOf(s, w, n1.personId))[0]?.resolution, "rejected");

    // Same person: a withdrawn person and the visitor's own live answer. Merged, active again, both rows audited.
    const m2 = email("same");
    const x2 = await person(s, w, { name: "Same Withdrawn", email: m2, status: "withdrawn" });
    const p2 = phone();
    const n2 = await form(s, w, { name: "Same Visitor", email: m2, phone: p2 });
    await selfQr(s, w, n2.personId, m2);
    assert.equal(await review.sameMatch(String(n2.reviewItemId), w.owner, w.ctx), "done");
    const merge = await q(s.client, w.ws, "SELECT id, rule, status, survivor_person_id, merged_person_id, snapshot ->> 'value' AS value FROM merges WHERE workspace_id = $1::uuid AND merged_person_id = $2::uuid", [n2.personId]);
    assert.deepEqual(merge.map((m) => [m.rule, m.status, m.survivor_person_id, m.value]), [["reviewed", "applied", x2, `manual:${n2.reviewItemId}`]]);
    assert.deepEqual(await kindsOf(s, w, x2), ["email", "phone"], "the free phone moved with the merge");
    assert.equal((await q(s.client, w.ws, "SELECT status FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [x2]))[0]?.status, "active");
    const [mergedAudit] = await audits(s, w, "review.merge", String(merge[0]?.id));
    assert.deepEqual([mergedAudit?.actor, (mergedAudit?.after as Row).decision, (mergedAudit?.after as Row).via], [w.owner, "merged", "visitor_form"]);
    const [status] = await audits(s, w, "person.status_change", x2);
    assert.deepEqual([status?.actor, (status?.before as Row).status, (status?.after as Row).status, (status?.after as Row).via, (status?.after as Row).review_item], [w.owner, "withdrawn", "active", "review_match", n2.reviewItemId]);
    assert.equal((await itemOf(s, w, n2.personId))[0]?.resolution, "merged");
    // Undo stitch restores both sides apart.
    assert.deepEqual(await unstitchMerge(s.client, w.ctx, w.owner, x2, String(merge[0]?.id)), { ok: true });
    assert.deepEqual(await kindsOf(s, w, n2.personId), ["phone"]);

    // A card (staff's word, no answer of their own) never re-activates: merged, still withdrawn.
    const m3 = email("cardsame");
    const x3 = await person(s, w, { name: "Card Withdrawn", email: m3, status: "withdrawn" });
    const n3 = await card(s, w, { name: "Card Again", email: m3 });
    assert.equal(await review.sameMatch(String(n3.reviewItemId), w.owner, w.ctx), "done");
    assert.equal((await q(s.client, w.ws, "SELECT status FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [x3]))[0]?.status, "withdrawn");
    assert.deepEqual(await audits(s, w, "person.status_change", x3), []);

    // A visitor whose answer was withdrawn again before the decision does not re-activate either.
    const m4 = email("withdrewagain");
    const x4 = await person(s, w, { name: "Withdrew Twice", email: m4, status: "withdrawn" });
    const n4 = await form(s, w, { name: "Withdrew Twice", email: m4 });
    await selfQr(s, w, n4.personId, m4);
    await s.recorder.recordWithdrawal({ personId: n4.personId, purpose: "follow_up", actor: `person:${n4.personId}` }, w.ctx);
    assert.equal((await loadPendingMatches(s.client, w.ws)).find((m) => m.itemId === n4.reviewItemId)?.selfConsent, false);
    assert.equal(await review.sameMatch(String(n4.reviewItemId), w.owner, w.ctx), "done");
    assert.equal((await q(s.client, w.ws, "SELECT status FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [x4]))[0]?.status, "withdrawn");

    // Under 18: Same person is refused and nothing changes; Keep still works.
    const mph = phone();
    const minor = await person(s, w, { name: "Under Eighteen", phone: mph, minor: true });
    const minorBefore = await stateOf(s, w, minor);
    const n5 = await form(s, w, { name: "Under Eighteen", phone: mph, email: email("u18") });
    assert.equal(await review.sameMatch(String(n5.reviewItemId), w.owner, w.ctx), "minor");
    assert.equal(await stateOf(s, w, minor), minorBefore);
    assert.equal((await itemOf(s, w, n5.personId))[0]?.resolution, null, "still waiting");
    assert.equal(await review.keepMatch(String(n5.reviewItemId), w.owner, w.ctx), "done");

    // The existing person was merged into someone since: the decision joins the survivor, not the merged-away row.
    const m6 = email("chain");
    const y = await person(s, w, { name: "Chain Survivor", phone: phone() });
    const x6 = await person(s, w, { name: "Chain Middle", email: m6 });
    const n6 = await form(s, w, { name: "Chain Visitor", email: m6 });
    await withWorkspace(s.client, w.ws, async (tx) => {
      // x6 joined y by a reviewer earlier (as a quick lead's Same person would), with its details.
      await tx.query("INSERT INTO merges (id, workspace_id, survivor_person_id, merged_person_id, rule, status, snapshot) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'reviewed', 'applied', $5::jsonb)", [
        randomUUID(),
        w.ws,
        y,
        x6,
        JSON.stringify({ id: `merge_manual_${x6}`, seq: 99, survivorId: y, mergedId: x6, rule: "reviewed", value: "manual:test", status: "applied", at: "2026-12-08T00:00:00.000Z", snapshot: { survivor: { id: y, name: null, organisation: null, emails: [], phones: [], facts: [], sourceItemIds: [] }, merged: { id: x6, name: null, organisation: null, emails: [m6], phones: [], facts: [], sourceItemIds: [] } } }),
      ]);
      await tx.query("UPDATE identities SET person_id = $3::uuid WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [w.ws, x6, y]);
    });
    assert.equal(await review.sameMatch(String(n6.reviewItemId), w.owner, w.ctx), "done");
    const chain = await q(s.client, w.ws, "SELECT survivor_person_id FROM merges WHERE workspace_id = $1::uuid AND merged_person_id = $2::uuid", [n6.personId]);
    assert.deepEqual(chain.map((c) => c.survivor_person_id), [y]);

    // An item of another workspace is not found.
    const other = await newTrustWorkspace(s.client, { name: "w3c8-decide-other" });
    const m7 = email("cross");
    await person(s, w, { name: "Cross Existing", email: m7 });
    const n7 = await form(s, w, { name: "Cross Visitor", email: m7 });
    assert.equal(await review.sameMatch(String(n7.reviewItemId), other.owner, other.ctx), "gone");
    assert.equal(await review.keepMatch(String(n7.reviewItemId), other.owner, other.ctx), "gone");
    assert.equal((await itemOf(s, w, n7.personId))[0]?.resolution, null);
  });
});

/** Waiters on the review-identity lock of `ws` (an advisory lock on the 64-bit hashtextextended key). */
async function lockWaiters(admin: Pool, ws: string): Promise<number> {
  const r = await admin.query(
    "SELECT count(*)::int AS n FROM pg_locks l, (SELECT hashtextextended($1, 0) AS k) key WHERE l.locktype = 'advisory' AND NOT l.granted " +
      "AND l.classid::bigint = ((key.k >> 32) & 4294967295) AND l.objid::bigint = (key.k & 4294967295) AND l.objsubid = 1",
    [reviewIdentityKey(ws)],
  );
  return Number(r.rows[0]?.n ?? 0);
}

async function until(check: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`timed out waiting for ${what}`);
}

test("a decision and a booth form wait on the review-identity lock and run one after the other; two decisions at once decide once", { skip }, async () => {
  const admin = await openPool();
  try {
    await withApp(async (s) => {
      const w = await newTrustWorkspace(s.client, { name: "w3c8-lock" });
      const review = createPgReviewActionStore(s.client);
      const mail = email("lock");
      const existing = await person(s, w, { name: "Lock Existing", email: mail });
      const free = phone();
      const n1 = await form(s, w, { name: "Lock Visitor", email: mail, phone: free });

      // Something else holds the lock (as pipeline_resolve or Undo stitch would).
      let release: () => void = () => undefined;
      const held = new Promise<void>((r) => (release = r));
      let holding = false;
      const holder = s.tx.runner.run(w.ws, async () => {
        await lockReviewIdentity(s.client, w.ws);
        holding = true;
        await held;
      });
      await until(async () => holding, "the holder to take the lock");
      const decided = review.sameMatch(String(n1.reviewItemId), w.owner, w.ctx);
      // The free phone moves to the existing person when the decision runs; the second form names it either way.
      const second = form(s, w, { name: "Lock Second", phone: free });
      await until(async () => (await lockWaiters(admin, w.ws)) === 2, "the decision and the form to wait on the lock");
      assert.equal(await mergeCount(s, w), 0, "nothing happened while the lock was held");
      release();
      await holder;
      const [outcome, r2] = await Promise.all([decided, second]);
      assert.equal(outcome, "done");
      assert.equal(r2.pending, true, "the second form is a pending match whichever ran first");
      assert.ok([existing, n1.personId].includes(String(r2.matchedPersonId)));
      assert.deepEqual(await kindsOf(s, w, r2.personId), [], "the phone stays with its holder");
      assert.equal((await q(s.client, w.ws, "SELECT person_id FROM identities WHERE workspace_id = $1::uuid AND kind = 'phone' AND value_normalised = $2", [free]))[0]?.person_id, existing, "after the merge it is the existing person's");
      assert.equal(await lockWaiters(admin, w.ws), 0);

      // Two reviewers decide one item at the same moment: one wins, the other is told it was decided; one audit row.
      const n2 = await form(s, w, { name: "Race Visitor", email: mail });
      const both = await Promise.all([review.sameMatch(String(n2.reviewItemId), w.owner, w.ctx), review.keepMatch(String(n2.reviewItemId), w.staff, w.ctx)]);
      assert.deepEqual([...both].sort(), ["decided", "done"]);
      const resolution = (await itemOf(s, w, n2.personId))[0]?.resolution;
      const merges = await q(s.client, w.ws, "SELECT id FROM merges WHERE workspace_id = $1::uuid AND merged_person_id = $2::uuid", [n2.personId]);
      assert.equal(resolution, both[0] === "done" ? "merged" : "rejected");
      assert.equal(merges.length, resolution === "merged" ? 1 : 0);
      const decisions = await q(s.client, w.ws, "SELECT action FROM audit_log WHERE workspace_id = $1::uuid AND action IN ('review.merge', 'review.keep_apart') AND (entity_id = $2 OR after ->> 'merged' = $2)", [n2.personId]);
      assert.equal(decisions.length, 1);
      assert.equal(PENDING_FACT_KIND, "pending_match");
    });
  } finally {
    await admin.end();
  }
});
