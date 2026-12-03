// CR-02 W3-C8 through each entry path as wired (CR2-R34.1, CR2-P8; CR1-R50.1, CR-S05). Needs ZC's requests to ZF
// (src/views/public-store.ts), ZE (src/modules/capture/index.ts, pg-store.ts) and ZI (src/modules/consent/ledger/pg-store.ts):
//   - the booth form (submitVisitor with the Postgres PersonWriter): a visitor whose email someone who withdrew holds gets their
//     receipt on a new person, the withdrawn person is not changed or drafted for, and /review lists a booth form match; the same
//     visitor again is a pending match too; "Same person" then makes the withdrawn person active through the visitor's own
//     answer, which the Consent_Gate counts for them, and Undo stitch takes it back out;
//   - the guardian form (a college fair "No, I am under 18"): only the student's name is kept, so nothing is matched even when
//     the guardian's phone is someone's in the workspace, and that person is not changed;
//   - the handshake answer (createPgHandshake): a capture person who withdrew does not take the answer (the token stays unused,
//     the plain form makes a pending match); an active capture person takes the free phone, and the held email waits on review;
//   - the card (the capture_process job): a card whose email someone holds makes a new person with no basis, no follow-up and a
//     card match on /review; the person who held it is unchanged.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied). Synthetic data only: example.com and +91 99999 0xxxx.
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { issueChallenge, leadingZeroBits, POW_BITS } from "../../src/platform/security/pow.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { callHandler } from "../../src/platform/jobs/index.ts";
import type { Gateway } from "../../src/platform/ai-gateway/index.ts";
import { issueHandshakeToken } from "../../src/modules/consent/handshake.ts";
import { submitVisitor, type VisitorDeps } from "../../src/views/public-consent.ts";
import { createPgEventContextLoader, createPgHandshake, createPgPersonWriter, createPgPublicResolver, issueReceiptToken } from "../../src/views/public-store.ts";
import { eventToken } from "../../src/views/events.ts";
import { createPgComposer } from "../../src/modules/drafts/compose-pg.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { createPgGuardianStore } from "../../src/modules/guardian/pg-store.ts";
import { captureHandlers } from "../../src/modules/capture/pg-store.ts";
import { CAPTURE_QUEUE, PENDING_MATCH_WORDS } from "../../src/modules/capture/index.ts";
import type { CardReader } from "../../src/modules/cards/reader.ts";
import { PENDING_REVIEW_REF } from "../../src/modules/identity/pending-match.ts";
import { createPgReviewActionStore } from "../../src/views/review-actions-store.ts";
import { loadPendingMatches } from "../../src/views/review-store.ts";
import { pendingMatchRow, PENDING_MATCH_WORDS as ROW_WORDS } from "../../src/views/review.ts";
import { unstitchMerge } from "../../src/views/unstitch-store.ts";
import { skip, type Pool, type Row } from "./pg-helpers.ts";
import { MASTER, newTrustWorkspace, openAppPool, reservedPhone, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

type S = ReturnType<typeof trustServices>;
const POW_KEY = ["pow", "key", "for", "w3c8"].join("-");
const NOW = Date.parse("2026-12-08T08:00:00.000Z");
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const q = (client: TxClient, ws: string, sql: string, params: unknown[] = []): Promise<Row[]> => withWorkspace(client, ws, async (tx) => rowsOf(await tx.query(sql, [ws, ...params])));
let n = 6300;
const phone = (): string => reservedPhone(n++);
const email = (tag: string): string => `${tag}.${n++}@example.com`;

function solve(challenge: string): string {
  for (let i = 0; ; i++) if (leadingZeroBits(createHash("sha256").update(`${challenge}:${i}`).digest()) >= POW_BITS) return String(i);
}
const filled = (over: Record<string, unknown>) => {
  const challenge = issueChallenge(POW_KEY, NOW);
  return { name: "Visitor", email: "", phone: "", organisation: "", website: "", powChallenge: challenge, powNonce: solve(challenge), ticked: ["follow_up"], ...over };
};

function visitorDeps(s: S, app: Pool): VisitorDeps {
  return {
    resolver: createPgPublicResolver(app),
    loadEvent: createPgEventContextLoader(s.client),
    people: createPgPersonWriter(s.client),
    recorderFor: () => s.recorder,
    issueReceiptToken: (ws, id, h) => issueReceiptToken(s.client, ws, id, h),
    guardian: createPgGuardianStore(s.client, { masterKey: MASTER }),
    handshake: createPgHandshake(s.client),
    compose: {
      draft: createPgComposer({ client: s.client, appBaseUrl: "https://app.example" }),
      existing: (ws, personId) => createPgDraftStore(s.client).forPerson(ws, personId),
    },
    tx: s.tx.runner,
    powSecret: POW_KEY,
    nowMs: () => NOW,
  };
}

/** An event with its Booth_QR token. */
async function event(s: S, w: Workspace, kind = "trade_show"): Promise<{ id: string; token: string }> {
  const id = randomUUID();
  const t = eventToken(MASTER, w.ws, id);
  await withWorkspace(s.client, w.ws, async (tx) => {
    await tx.query("INSERT INTO events (id, workspace_id, name, kind, notice_version, notice_text) VALUES ($1::uuid, $2::uuid, 'W3-C8 Expo', $3, 'n1', 'Notice')", [id, w.ws, kind]);
    await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'visitor_form', $3::uuid)", [w.ws, t.hash, id]);
  });
  return { id, token: t.token };
}

async function person(s: S, w: Workspace, o: { name: string; email?: string; phone?: string; status?: "active" | "withdrawn" }): Promise<string> {
  const id = randomUUID();
  await withWorkspace(s.client, w.ws, async (tx) => {
    await tx.query("INSERT INTO people (id, workspace_id, display_name, status) VALUES ($1::uuid, $2::uuid, $3, $4)", [id, w.ws, o.name, o.status ?? "active"]);
    if (o.email) await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [w.ws, id, o.email]);
    if (o.phone) await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'phone', $3)", [w.ws, id, o.phone]);
  });
  return id;
}

const stateOf = async (s: S, w: Workspace, id: string): Promise<string> =>
  JSON.stringify(
    await q(s.client, w.ws, "SELECT p.status, p.organisation_id, coalesce((SELECT array_agg(i.kind || ':' || i.value_normalised ORDER BY i.kind) FROM identities i WHERE i.person_id = p.id), '{}') AS ids FROM people p WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid", [id]),
  );
const receiptPeople = async (s: S, w: Workspace): Promise<string[]> => (await q(s.client, w.ws, "SELECT DISTINCT person_id FROM consent_receipts WHERE workspace_id = $1::uuid")).map((r) => String(r.person_id));
const itemsFor = (s: S, w: Workspace, personId: string) =>
  q(s.client, w.ws, "SELECT ri.id, ri.resolution, f.value ->> 'matchedPersonId' AS matched, f.value ->> 'via' AS via FROM review_items ri JOIN facts f ON f.id = ri.fact_id WHERE ri.workspace_id = $1::uuid AND ri.source_ref = $2", [`${PENDING_REVIEW_REF}:${personId}`]);

async function withApp(fn: (s: S, app: Pool) => Promise<void>): Promise<void> {
  const app = await openAppPool(8);
  try {
    await fn(trustServices(app), app as unknown as Pool);
  } finally {
    await app.end();
  }
}

test("the booth form: a returning withdrawn person's email makes a new person and a review item; Same person re-activates through their own answer", { skip }, async () => {
  await withApp(async (s, app) => {
    const w = await newTrustWorkspace(s.client, { name: "w3c8-booth" });
    const deps = visitorDeps(s, app);
    const ev = await event(s, w);
    const mail = email("returning");
    const x = await person(s, w, { name: "Returning Withdrawn", email: mail, status: "withdrawn" });
    const before = await stateOf(s, w, x);
    const newPhone = phone();
    const r = await submitVisitor(deps, ev.token, filled({ name: "Returning Visitor", email: mail.toUpperCase(), phone: newPhone, ticked: ["follow_up"] }));
    assert.ok(r.ok && r.kind === "receipt", JSON.stringify(r));
    assert.equal(await stateOf(s, w, x), before, "nothing added to the withdrawn person, and not re-activated");
    const owners = await receiptPeople(s, w);
    assert.equal(owners.length, 1);
    const added = owners[0] as string;
    assert.notEqual(added, x, "the visitor's receipts are on the new person");
    assert.deepEqual((await itemsFor(s, w, added)).map((i) => [i.matched, i.via, i.resolution]), [[x, "visitor_form", null]]);
    assert.deepEqual(await q(s.client, w.ws, "SELECT id FROM drafts WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [x]), [], "no draft for the person who withdrew");
    const drafts = await q(s.client, w.ws, "SELECT channel, origin FROM drafts WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [added]);
    assert.deepEqual(drafts.map((d) => [d.channel, d.origin]), [["whatsapp", "visitor_qr"]], "only to the visitor's own new phone");
    assert.deepEqual(await s.gate.allow({ personId: x, purpose: "follow_up", channel: "email" }, w.ctx), { allowed: false, reason: "no consent receipt for this purpose" });
    const listed = (await loadPendingMatches(s.client, w.ws)).find((m) => m.added.id === added);
    assert.ok(listed);
    const row = pendingMatchRow(listed);
    assert.equal(row.reasonLabel, ROW_WORDS.visitor_form.label);
    assert.ok(!JSON.stringify(row).includes("Returning Withdrawn"), "a withdrawn person is not named");

    // The same visitor again: a second pending match, still nothing on the withdrawn person.
    const again = await submitVisitor(deps, ev.token, filled({ name: "Returning Visitor", email: mail, ticked: ["follow_up"] }));
    assert.ok(again.ok);
    assert.equal(await stateOf(s, w, x), before);
    assert.equal((await receiptPeople(s, w)).includes(x), false);

    // Same person: merged, active again through the visitor's own answer, which the gate now counts for them.
    const review = createPgReviewActionStore(s.client);
    assert.equal(await review.sameMatch(String(listed.itemId), w.owner, w.ctx), "done");
    assert.equal((await q(s.client, w.ws, "SELECT status FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [x]))[0]?.status, "active");
    assert.deepEqual(await s.gate.allow({ personId: x, purpose: "follow_up", channel: "email" }, w.ctx), { allowed: true });
    assert.deepEqual(await s.gate.allow({ personId: x, purpose: "follow_up", channel: "whatsapp" }, w.ctx), { allowed: true });
    assert.equal((await s.gate.allow({ personId: x, purpose: "marketing_email", channel: "email" }, w.ctx)).allowed, false, "only what they ticked");
    const merge = await q(s.client, w.ws, "SELECT id FROM merges WHERE workspace_id = $1::uuid AND merged_person_id = $2::uuid", [added]);
    assert.deepEqual(await unstitchMerge(s.client, w.ctx, w.owner, x, String(merge[0]?.id)), { ok: true });
    assert.equal((await s.gate.allow({ personId: x, purpose: "follow_up", channel: "whatsapp" }, w.ctx)).allowed, false, "Undo stitch takes the answer back out");
    assert.equal((await s.verifier.verifyStored({ workspaceId: w.ws })).ok, true);
  });
});

test("the guardian form keeps the student's name only: nobody is matched or changed, even when the guardian's phone is someone's", { skip }, async () => {
  await withApp(async (s, app) => {
    const w = await newTrustWorkspace(s.client, { name: "w3c8-guardian" });
    const deps = visitorDeps(s, app);
    const fair = await event(s, w, "college_fair");
    const parentPhone = phone();
    const parent = await person(s, w, { name: "Existing Parent", phone: parentPhone, status: "withdrawn" });
    const before = await stateOf(s, w, parent);
    const r = await submitVisitor(deps, fair.token, filled({ name: "Young Student", age: "minor", guardianContact: parentPhone, ticked: [] }));
    assert.ok(r.ok && r.kind === "guardian", JSON.stringify(r));
    assert.equal(await stateOf(s, w, parent), before);
    assert.deepEqual(await q(s.client, w.ws, "SELECT kind FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [r.personId]), [], "no contact kept for the minor");
    assert.deepEqual(await q(s.client, w.ws, "SELECT id FROM review_items WHERE workspace_id = $1::uuid"), []);
    assert.deepEqual(await q(s.client, w.ws, "SELECT id FROM merges WHERE workspace_id = $1::uuid"), []);
  });
});

test("the handshake answer: a withdrawn capture person takes nothing; an active one takes the free phone and the held email waits", { skip }, async () => {
  await withApp(async (s, app) => {
    const w = await newTrustWorkspace(s.client, { name: "w3c8-handshake-path" });
    const deps = visitorDeps(s, app);
    const ev = await event(s, w);
    const capture = async (personId: string): Promise<{ id: string; token: string }> => {
      const id = randomUUID();
      await withWorkspace(s.client, w.ws, (tx) =>
        tx.query("INSERT INTO captures (id, workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, person_id, status) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, now(), 'warm', 'not_asked', $6::uuid, 'done')", [id, w.ws, ev.id, `w3c8-${id}`, w.staff, personId]),
      );
      const t = await s.tx.runner.run(w.ws, () => issueHandshakeToken(s.client, w.ws, id));
      return { id, token: t.token };
    };

    // The card's person withdrew: the answer does not re-activate them; the plain form makes a pending match instead.
    const mail = email("withdrewcard");
    const gone = await person(s, w, { name: "Withdrew Card", email: mail, status: "withdrawn" });
    const goneBefore = await stateOf(s, w, gone);
    const c1 = await capture(gone);
    const r1 = await submitVisitor(deps, ev.token, filled({ name: "Withdrew Card", email: mail, capture: c1.token }));
    assert.ok(r1.ok);
    assert.equal(await stateOf(s, w, gone), goneBefore);
    assert.deepEqual(await q(s.client, w.ws, "SELECT used_at FROM capture_handshake_tokens WHERE workspace_id = $1::uuid AND capture_id = $2::uuid", [c1.id]), [{ used_at: null }]);
    const r1Person = (await q(s.client, w.ws, "SELECT DISTINCT person_id FROM consent_receipts WHERE workspace_id = $1::uuid"))[0]?.person_id;
    assert.notEqual(r1Person, gone);
    assert.deepEqual((await itemsFor(s, w, String(r1Person))).map((i) => [i.matched, i.via]), [[gone, "visitor_form"]]);

    // An active card person: the visitor's new phone joins them; an email someone else holds stays and waits on review.
    const cardMail = email("activecard");
    const holderMail = email("holder");
    const captured = await person(s, w, { name: "Active Card", email: cardMail });
    const holder = await person(s, w, { name: "Email Holder", email: holderMail });
    const holderBefore = await stateOf(s, w, holder);
    const c2 = await capture(captured);
    const newPhone = phone();
    const r2 = await submitVisitor(deps, ev.token, filled({ name: "Active Card", email: holderMail, phone: newPhone, capture: c2.token, ticked: ["follow_up"] }));
    assert.ok(r2.ok);
    assert.equal(await stateOf(s, w, holder), holderBefore);
    assert.deepEqual((await q(s.client, w.ws, "SELECT kind, value_normalised FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY kind", [captured])).map((i) => `${i.kind}:${i.value_normalised}`), [`email:${cardMail}`, `phone:${newPhone}`]);
    assert.deepEqual((await itemsFor(s, w, captured)).map((i) => [i.matched, i.via]), [[holder, "handshake"]]);
    const rc = await q(s.client, w.ws, "SELECT person_id, evidence_ref FROM consent_receipts WHERE workspace_id = $1::uuid AND evidence_ref LIKE $2", [`%capture:${c2.id}`]);
    assert.ok(rc.length > 0 && rc.every((x) => x.person_id === captured), "the visitor's own basis on the capture's person");
    assert.deepEqual(await q(s.client, w.ws, "SELECT id FROM merges WHERE workspace_id = $1::uuid"), []);
    assert.equal(hashToken(c2.token).length, 32);
  });
});

test("a card whose email someone holds: a new person, no basis, no follow-up, a card match on review; the holder unchanged", { skip }, async () => {
  await withApp(async (s) => {
    const w = await newTrustWorkspace(s.client, { name: "w3c8-card" });
    const mail = email("cardheld");
    const holder = await person(s, w, { name: "Card Holder Existing", email: mail, status: "withdrawn" });
    const before = await stateOf(s, w, holder);
    const ev = await event(s, w);
    const card = { name: "Card Holder Again", organisation: "Rao Traders", email: mail, phone: "+91 99999 06399" };
    const box = { x: 0, y: 0, width: 1, height: 0.25 };
    const reader: CardReader = { read: async () => ({ ok: true, regions: [{ id: "r0", text: card.name, box }, { id: "r1", text: card.organisation, box }, { id: "r2", text: card.email, box }, { id: "r3", text: card.phone, box }], simulated: true, unreadable: false }) };
    const f = (name: string, value: string, region: string) => ({ name, value, region, confidence: 0.95 });
    const gateway = {
      run: (async (purpose: string) => {
        if (purpose !== "card_extract") throw new Error(`no ${purpose} in this test`);
        return { fields: [f("name", card.name, "r0"), f("organisation", card.organisation, "r1"), f("email", card.email, "r2"), f("phone", card.phone, "r3")] };
      }) as unknown as Gateway["run"],
      runTagged: (async () => {
        throw new Error("no follow-up may be written for a pending match");
      }) as unknown as Gateway["runTagged"],
    };
    const id = randomUUID();
    await withWorkspace(s.client, w.ws, (tx) =>
      tx.query("INSERT INTO captures (id, workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, image, image_type) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, now(), 'hot', 'card_given', $6, 'png')", [id, w.ws, ev.id, `w3c8-card-${id}`, w.staff, Buffer.from([1, ...randomBytes(15)])]),
    );
    const handle = captureHandlers({ client: s.client, gateway, masterKey: MASTER, reader, appBaseUrl: "https://app.example" })[CAPTURE_QUEUE];
    await callHandler(handle, { id: randomUUID(), workspaceId: w.ws, queue: CAPTURE_QUEUE, payload: { captureId: id, clockOffsetDays: 0 }, idempotencyKey: `${CAPTURE_QUEUE}:${id}`, attempts: 1, leaseToken: randomUUID() }, s.client);
    const [cap] = await q(s.client, w.ws, "SELECT person_id, status, fields ->> 'followUp' AS follow FROM captures WHERE workspace_id = $1::uuid AND id = $2::uuid", [id]);
    assert.equal(cap?.status, "done");
    assert.equal(cap?.follow, PENDING_MATCH_WORDS);
    const made = String(cap?.person_id);
    assert.notEqual(made, holder);
    assert.equal(await stateOf(s, w, holder), before, "the withdrawn holder gains nothing and stays withdrawn");
    assert.deepEqual(await receiptPeople(s, w), [], "no basis is recorded while it waits");
    assert.deepEqual(await q(s.client, w.ws, "SELECT id FROM drafts WHERE workspace_id = $1::uuid"), []);
    assert.deepEqual((await q(s.client, w.ws, "SELECT kind FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [made])).map((i) => i.kind), ["phone"]);
    assert.deepEqual((await itemsFor(s, w, made)).map((i) => [i.matched, i.via]), [[holder, "card_capture"]]);
  });
});
