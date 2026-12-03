// CR-02 W2-C4 and W2-C5 against a real Postgres (CR2-R2.4, CR2-R20.1, CR2-R20.2, CR2-R20.4, CR2-P8 examples):
//   - createPgManualPeople makes an anchor person with its organisation, contact, deal, note and one masked audit row;
//     card_given and staff_verbal record the basis as a card capture does (a receipt per channel), ask_via_qr records nothing;
//   - a possible match (a phone already held by someone who withdrew) makes a new person without that phone, an open review
//     item, no receipt, and changes nothing about the existing person; /review lists it and Today's count includes it;
//   - Keep as two people closes it; Same person merges the new person into the existing one (deal moved, status kept, no
//     consent recorded), and Undo stitch brings them back apart;
//   - a quick lead's follow-up through composeDraft's core (origin manual) waits for a card_given person;
//   - setDealValue changes an open deal's value with one audit row and leaves a closed deal alone.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied). Synthetic data only: example.com and +91 99999 0xxxx.
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgManualPeople, MANUAL_REVIEW_REF, WITHDRAWN_NAME } from "../../src/modules/people/manual-pg.ts";
import { enteredBy, ManualPersonRefused } from "../../src/modules/people/manual.ts";
import { createPgReviewActionStore } from "../../src/views/review-actions-store.ts";
import { countReviewWaiting, loadPendingMatches } from "../../src/views/review-store.ts";
import { loadPeople } from "../../src/views/people-store.ts";
import { unstitchMerge } from "../../src/views/unstitch-store.ts";
import { identityUuid } from "../../src/modules/identity/pg-store.ts";
import { createPgComposer } from "../../src/modules/drafts/compose-pg.ts";
import { FOLLOW_UP_BODY } from "../../src/views/people-new.ts";
import { openDealOf, setDealValue } from "../../src/modules/pipeline/pg-store.ts";
import { skip, type Row } from "./pg-helpers.ts";
import { MASTER, newTrustWorkspace, openAppPool, reservedPhone, trustServices } from "./trust-pg-fixtures.ts";

const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const q = (client: TxClient, ws: string, sql: string, params: unknown[] = []): Promise<Row[]> => withWorkspace(client, ws, async (tx) => rowsOf(await tx.query(sql, [ws, ...params])));
let n = 4100;
const phone = (): string => reservedPhone(n++);

test("createPersonManual: a new person with deal, note, audit and the capture flow's basis; ask_via_qr records nothing", { skip }, async () => {
  const pool = await openAppPool();
  try {
    const s = trustServices(pool);
    const w = await newTrustWorkspace(s.client, { name: "quick-lead-new" });
    const add = createPgManualPeople({ client: s.client, masterKey: MASTER });
    const ph = phone();
    const r = await add(
      { name: " Asha  Quicklead ", phone: ph, email: "asha.quicklead@example.com", organisation: "Rao Traders", quoteMinor: 48_500_000, note: "Wants a quote for school kits", consentMethod: "card_given" },
      enteredBy(w.ctx, w.staff),
    );
    assert.equal(r.matched, undefined);
    const [p] = await q(s.client, w.ws, "SELECT p.display_name, p.status, o.name AS org FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid", [r.personId]);
    assert.deepEqual({ ...p }, { display_name: "Asha Quicklead", status: "active", org: "Rao Traders" });
    assert.notEqual(r.personId[14], "5", "an anchor (uuid_v7), not a resolved person");
    const ids = await q(s.client, w.ws, "SELECT kind, value_normalised FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY kind", [r.personId]);
    assert.deepEqual(ids.map((i) => [i.kind, i.value_normalised]), [["email", "asha.quicklead@example.com"], ["phone", ph]]);
    const deals = await q(s.client, w.ws, "SELECT stage, value_minor::text AS v, currency FROM opportunities WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [r.personId]);
    assert.deepEqual(deals.map((d) => [d.stage, d.v, d.currency]), [["quoted", "48500000", "INR"]]);
    const notes = await q(s.client, w.ws, "SELECT channel, direction, summary FROM interactions WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [r.personId]);
    assert.deepEqual(notes.map((x) => [x.channel, x.direction, x.summary]), [["manual", "note", "Wants a quote for school kits"]]);
    const receipts = await s.consent.receiptsForPerson(w.ws, r.personId);
    assert.deepEqual(receipts.map((x) => [x.purpose, x.channel, x.basis, x.method, x.capturedBy]).sort(), [
      ["follow_up", "email", "voluntary_provision", "card_given", w.staff],
      ["follow_up", "whatsapp", "voluntary_provision", "card_given", w.staff],
    ]);
    assert.equal((await s.gate.allow({ personId: r.personId, purpose: "follow_up", channel: "whatsapp" }, w.ctx)).allowed, true);
    const audit = await q(s.client, w.ws, "SELECT actor, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'person.create_manual' AND entity_id = $2", [r.personId]);
    assert.equal(audit.length, 1);
    assert.equal(audit[0]?.actor, w.staff);
    assert.doesNotMatch(JSON.stringify(audit[0]?.after), /Asha|Quicklead|example\.com|99999|Rao Traders|school/, "no personal value in the audit row");

    // The follow-up the drawer drafts: composeDraft's core, origin manual, the fixed body.
    const compose = createPgComposer({ client: s.client, appBaseUrl: "https://app.example.com", actor: w.staff });
    const d = await compose({ personId: r.personId, purpose: "follow_up", channel: "whatsapp", origin: "manual", body: FOLLOW_UP_BODY, actor: w.staff }, w.ctx);
    assert.equal(d.ok, true, JSON.stringify(d));
    const drafts = await q(s.client, w.ws, "SELECT origin, status FROM drafts WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [r.personId]);
    assert.deepEqual(drafts.map((x) => [x.origin, x.status]), [["manual", "waiting"]]);

    const verbal = await add({ name: "Ravi Quicklead", email: "ravi.quicklead@example.com", consentMethod: "staff_verbal" }, enteredBy(w.ctx, w.owner));
    assert.deepEqual((await s.consent.receiptsForPerson(w.ws, verbal.personId)).map((x) => [x.purpose, x.channel, x.method]), [["event_updates", "email", "staff_verbal"]]);
    const qr = await add({ name: "Meena Quicklead", phone: phone(), consentMethod: "ask_via_qr" }, enteredBy(w.ctx, w.owner));
    assert.deepEqual(await s.consent.receiptsForPerson(w.ws, qr.personId), [], "ask_via_qr records nothing");
    assert.deepEqual((await q(s.client, w.ws, "SELECT stage, value_minor FROM opportunities WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [qr.personId])).map((x) => [x.stage, x.value_minor]), [["new", null]]);
    await assert.rejects(add({ name: "No Member", phone: phone(), consentMethod: "card_given" }, w.ctx), (e: unknown) => e instanceof ManualPersonRefused && e.code === "no_member");
    await assert.rejects(add({ name: "Bad", phone: "12", consentMethod: "ask_via_qr" }, w.ctx), (e: unknown) => e instanceof ManualPersonRefused && e.code === "phone_invalid");
  } finally {
    await pool.end();
  }
});

test("a possible match goes to /review: the existing person keeps everything; Keep, Same person and Undo (CR2-R20.2, CR2-P8)", { skip }, async () => {
  const pool = await openAppPool();
  try {
    const s = trustServices(pool);
    const w = await newTrustWorkspace(s.client, { name: "quick-lead-match" });
    const add = createPgManualPeople({ client: s.client, masterKey: MASTER });
    const review = createPgReviewActionStore(s.client);

    // Someone who withdrew holds the phone.
    const existing = randomUUID();
    const held = phone();
    await withWorkspace(s.client, w.ws, async (tx) => {
      await tx.query("INSERT INTO people (id, workspace_id, display_name, status) VALUES ($1::uuid, $2::uuid, 'Kavita Withdrawn', 'withdrawn')", [existing, w.ws]);
      await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'phone', $3)", [w.ws, existing, held]);
    });
    const before = await q(s.client, w.ws, "SELECT kind, value_normalised FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY kind, value_normalised", [existing]);
    const waitingBefore = await countReviewWaiting(s.client, w.ws);

    const r = await add({ name: "Kavita New", phone: held, email: "kavita.new@example.com", quoteMinor: 100_000, consentMethod: "card_given" }, enteredBy(w.ctx, w.staff));
    assert.deepEqual(r.matched, { id: existing, name: WITHDRAWN_NAME });
    assert.notEqual(r.personId, existing);
    assert.deepEqual(await q(s.client, w.ws, "SELECT kind, value_normalised FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY kind, value_normalised", [existing]), before, "nothing added to the existing person");
    assert.equal((await q(s.client, w.ws, "SELECT status FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [existing]))[0]?.status, "withdrawn", "not re-activated");
    assert.deepEqual((await q(s.client, w.ws, "SELECT kind FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [r.personId])).map((x) => x.kind), ["email"], "the held phone stays where it was");
    assert.deepEqual(await s.consent.receiptsForPerson(w.ws, r.personId), [], "no basis while a reviewer decides");
    assert.equal((await q(s.client, w.ws, "SELECT count(*)::int AS n FROM merges WHERE workspace_id = $1::uuid")) [0]?.n, 0, "never an automatic merge");
    const items = await q(s.client, w.ws, "SELECT id, reason, resolution, source_ref FROM review_items WHERE workspace_id = $1::uuid AND import_ref = $2", [MANUAL_REVIEW_REF]);
    assert.equal(items.length, 1);
    assert.deepEqual([items[0]?.reason, items[0]?.resolution, items[0]?.source_ref], ["possible_duplicate", null, `manual:${r.personId}`]);
    const listed = await loadPendingMatches(s.client, w.ws);
    assert.equal(listed.length, 1);
    assert.deepEqual([listed[0]?.added.id, listed[0]?.existing.id, listed[0]?.existing.status, listed[0]?.kinds], [r.personId, existing, "withdrawn", ["phone"]]);
    assert.equal(await countReviewWaiting(s.client, w.ws), waitingBefore + 1);

    // Keep as two people.
    const itemId = String(items[0]?.id);
    assert.equal(await review.keepMatch(itemId, w.owner, w.ctx), "done");
    assert.equal(await review.keepMatch(itemId, w.owner, w.ctx), "decided");
    assert.equal((await loadPendingMatches(s.client, w.ws)).length, 0);
    assert.equal(await countReviewWaiting(s.client, w.ws), waitingBefore);

    // A second lead, an active existing person: Same person.
    const active = randomUUID();
    const p2 = phone();
    await withWorkspace(s.client, w.ws, async (tx) => {
      await tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, 'Suresh Existing')", [active, w.ws]);
      await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', 'suresh.existing@example.com')", [w.ws, active]);
    });
    const r2 = await add({ name: "Suresh E", email: "Suresh.Existing@example.com", phone: p2, quoteMinor: 250_000, consentMethod: "ask_via_qr" }, enteredBy(w.ctx, w.staff));
    assert.deepEqual(r2.matched, { id: active, name: "Suresh Existing" });
    const item2 = String((await loadPendingMatches(s.client, w.ws))[0]?.itemId);
    assert.equal(await review.sameMatch(item2, w.owner, w.ctx), "done");
    assert.equal(await review.sameMatch(item2, w.owner, w.ctx), "decided");
    const merge = await q(s.client, w.ws, "SELECT id, rule, status, survivor_person_id, merged_person_id FROM merges WHERE workspace_id = $1::uuid");
    assert.deepEqual(merge.map((m) => [m.rule, m.status, m.survivor_person_id, m.merged_person_id]), [["reviewed", "applied", active, r2.personId]]);
    assert.deepEqual((await q(s.client, w.ws, "SELECT value_minor::text AS v FROM opportunities WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [active])).map((x) => x.v), ["250000"], "the deal moved");
    assert.deepEqual((await q(s.client, w.ws, "SELECT kind FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY kind", [active])).map((x) => x.kind), ["email", "phone"]);
    const people = await loadPeople(s.client, w.ws);
    assert.equal(people.people.some((p) => p.personId === r2.personId), false, "the merged person is not listed");
    assert.deepEqual(await s.consent.receiptsForPerson(w.ws, active), [], "no consent recorded by the decision");

    // Undo stitch restores both.
    const undo = await unstitchMerge(s.client, w.ctx, w.owner, active, String(merge[0]?.id));
    assert.deepEqual(undo, { ok: true });
    assert.equal(String(merge[0]?.id), identityUuid(w.ws, `merge_manual_${r2.personId}`));
    assert.ok((await loadPeople(s.client, w.ws)).people.some((p) => p.personId === r2.personId), "back after Undo");
    assert.deepEqual((await q(s.client, w.ws, "SELECT kind FROM identities WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [r2.personId])).map((x) => x.kind), ["phone"]);
  } finally {
    await pool.end();
  }
});

test("setDealValue: an open deal's value with one audit row; a closed deal and the same value change nothing (CR2-R20.4)", { skip }, async () => {
  const pool = await openAppPool();
  try {
    const s = trustServices(pool);
    const w = await newTrustWorkspace(s.client, { name: "quick-lead-value" });
    const add = createPgManualPeople({ client: s.client, masterKey: MASTER });
    const r = await add({ name: "Value Person", phone: phone(), consentMethod: "ask_via_qr" }, enteredBy(w.ctx, w.owner));
    const deal = await openDealOf(s.client, w.ws, r.personId);
    assert.ok(deal);
    assert.equal(deal.valueMinor, null);
    assert.deepEqual(await setDealValue(s.client, w.ctx, deal.id, 48_500_000, w.owner), { ok: true, opportunityId: deal.id, personId: r.personId, changed: true });
    assert.deepEqual(await setDealValue(s.client, w.ctx, deal.id, 48_500_000, w.owner), { ok: true, opportunityId: deal.id, personId: r.personId, changed: false });
    assert.equal((await openDealOf(s.client, w.ws, r.personId))?.valueMinor, 48_500_000);
    const audit = await q(s.client, w.ws, "SELECT before, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'opportunity.value_change' AND entity_id = $2", [deal.id]);
    assert.equal(audit.length, 1);
    assert.deepEqual([(audit[0]?.before as { valueMinor: unknown }).valueMinor, (audit[0]?.after as { valueMinor: unknown }).valueMinor], [null, 48_500_000]);
    await withWorkspace(s.client, w.ws, (tx) => tx.query("UPDATE opportunities SET stage = 'lost', closed_at = now(), lost_reason = 'price' WHERE id = $1::uuid AND workspace_id = $2::uuid", [deal.id, w.ws]));
    assert.deepEqual(await setDealValue(s.client, w.ctx, deal.id, 1, w.owner), { ok: false, code: "closed" });
    assert.equal(await openDealOf(s.client, w.ws, r.personId), null);
    assert.deepEqual(await setDealValue(s.client, w.ctx, randomUUID(), 1, w.owner), { ok: false, code: "not_found" });
  } finally {
    await pool.end();
  }
});
