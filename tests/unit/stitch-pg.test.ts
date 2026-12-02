// Postgres tests for the Person page's Stitch_Board (CR-01 tasks 24.1, 25.1, 25.3): CR1-R33.2, CR1-R33.5, CR1-R34a.1,
// CR1-R35.3, AC-R8.3. loadStitch reads sources, facts with their AI purpose and model, the card, the receipts with their ledger
// seqs and the gate; unstitch restores both people with one masked audit row and keeps them apart; the gate test is refused
// outside a demo copy and runs the real withdrawal and basis recorder inside one.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app).
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createPgTx, type PgPool, type PgTx } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { createLedger } from "../../src/modules/consent/ledger/index.ts";
import { createReceiptSigner } from "../../src/modules/consent/receipt/index.ts";
import { createBasisRecorder } from "../../src/modules/consent/gate/basis.ts";
import { createConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createLedgerVerifier } from "../../src/modules/consent/verifier/index.ts";
import { createPgFactStore } from "../../src/modules/extract/pipeline/pg-store.ts";
import { createIdentityResolver, type SourceItem } from "../../src/modules/identity/index.ts";
import { createPgIdentityStore, identityUuid, LISTED_PERSON_SQL } from "../../src/modules/identity/pg-store.ts";
import { createPgPersonWriter } from "../../src/views/public-store.ts";
import { loadStitch, loadStitchAudit } from "../../src/views/stitch-store.ts";
import { auditLensView, stitchView } from "../../src/views/stitch.ts";
import { loadMerges, unstitchMerge } from "../../src/views/unstitch-store.ts";
import { mergeHistoryRows } from "../../src/views/unstitch.ts";
import { createGateTestDeps, livePurposes } from "../../src/views/gate-test-store.ts";
import { DEMO_RECONSENT_NOTE, gateTestAction } from "../../src/views/gate-test.ts";
import { asRole, newWorkspace, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";

const MASTER = "test-master-key-for-stitch-board-0001";
const keys = createKeyService(MASTER);

const memberOf = async (pool: Pool, ws: string): Promise<string> =>
  (await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws]))).rows[0].id as string;

const rows = (tx: PgTx, ws: string, sql: string, params: unknown[]): Promise<Row[]> =>
  withWorkspace(tx.client, ws, async (q) => ((await q.query(sql, params)) as { rows: Row[] }).rows);

/** A visitor who agreed to follow-ups at a booth (self QR), with a chat that quotes a price and a promise, and a read card. */
async function boardFixture(pool: Pool, opts: { demo?: boolean } = {}) {
  const ws = randomUUID();
  await asRole(pool, "ap_app", ws, (q) =>
    q(`INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at) VALUES ($1::uuid, 'stitch-test', 'k1', ${opts.demo ? "now() + interval '1 day'" : "NULL"})`, [ws]),
  );
  const tx = createPgTx(pool as unknown as PgPool);
  const ctx = { workspaceId: ws, clockOffsetDays: 0 };
  const member = await memberOf(pool, ws);
  const consent = createPgConsentStore(tx.client);
  const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys, signingKeyId: "k1" }), ledger: createLedger({ store: consent }), store: consent });
  const tag = randomUUID().slice(0, 8);
  const visitor = { name: "Rohan Mehta", organisation: `Apex Engineering ${tag}`, phone: "+919999901054", email: `rohan.${tag}@example.test` };
  const eventId = (await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Mumbai Expo', 'expo') RETURNING id", [ws]))).rows[0].id as string;
  const personId = await tx.runner.run(ws, async () => {
    const id = await createPgPersonWriter(tx.client).ensure(ws, visitor, { via: "visitor_form", ctx });
    await recorder.recordSelfQr(
      { personId: id, noticeVersion: "v1", personal: { name: visitor.name, phone: visitor.phone }, ticks: [{ purpose: "follow_up", channel: "whatsapp" }], evidenceRef: `event:${eventId};form:${randomUUID()}` },
      ctx,
    );
    return id;
  });
  const chat = ["[2026-11-01 10:00] Rohan Mehta: Hello", "[2026-11-01 10:01] You: Hello Rohan", "[2026-11-01 10:05] Rohan Mehta: Rs 52,000 for 300 boxes is fine", "[2026-11-01 10:06] You: I will send the sample set by Friday"].join("\n");
  const ids = await asRole(pool, "ap_app", ws, async (q) => {
    const item = (await q("INSERT INTO source_items (workspace_id, kind, occurred_at, author_label, text, raw_ref) VALUES ($1::uuid, 'chat_window', '2026-11-01T10:00:00Z', 'Rohan Mehta', $2, 'lines:200-203') RETURNING id", [ws, chat])).rows[0].id as string;
    await q("INSERT INTO interactions (workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary) VALUES ($1::uuid, $2::uuid, $3::uuid, 'whatsapp', 'inbound', '2026-11-01T10:05:00Z', 'Rs 52,000 for 300 boxes is fine')", [ws, personId, item]);
    const card = {
      cardId: "c1",
      name: { value: "Rohan Mehta", confidence: 0.97, regionId: "r1", box: { x: 0.08, y: 0.12, width: 0.8, height: 0.1 } },
      title: { value: "Purchase Manager", confidence: 0.88, regionId: "r2", box: { x: 0.08, y: 0.25, width: 0.8, height: 0.1 } },
      organisation: null, phones: [], emails: [], website: null, address: null, other: [],
    };
    const capture = (await q(
      "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_at, tag, agreement, status, fields, card, image, image_type, simulated, person_id) " +
        "VALUES ($1::uuid, $2::uuid, $3, now() - interval '1 day', 'hot', 'not_asked', 'done', $4::jsonb, $5::jsonb, $6, 'png', true, $7::uuid) RETURNING id",
      [ws, eventId, `stitch-${tag}`, JSON.stringify({ name: "Rohan Mehta", title: "Purchase Manager" }), JSON.stringify(card), randomBytes(24), personId],
    )).rows[0].id as string;
    return { item, capture };
  });
  const bare = ids.item.replace(/-/g, "");
  const fid = () => randomUUID().replace(/-/g, "");
  await tx.runner.run(ws, () =>
    createPgFactStore(tx.client).save([
      { id: fid(), workspaceId: ws, importId: "imp-stitch", kind: "price", value: "Rs 52,000", quote: "Rs 52,000 for 300 boxes is fine", sourceId: bare, confidence: "high", simulated: false, aiPurpose: "chat_extract", aiModel: "anthropic.example-v1" },
      { id: fid(), workspaceId: ws, importId: "imp-stitch", kind: "promise", value: "send the sample set", quote: "I will send the sample set by Friday", sourceId: bare, confidence: "high", simulated: true, aiPurpose: "chat_extract", aiModel: "simulator" },
      { id: fid(), workspaceId: ws, importId: "imp-stitch", kind: "phone", value: "+919999901054", quote: "Rs 52,000 for 300 boxes is fine", sourceId: bare, confidence: "high", simulated: false },
    ]),
  );
  await asRole(pool, "ap_app", ws, (q) =>
    q("INSERT INTO facts (workspace_id, person_id, kind, value, quote, source_ref, import_ref) VALUES ($1::uuid, $2::uuid, 'promise_due', to_jsonb('2026-11-07'::text), 'I will send the sample set by Friday', $3, 'imp-stitch')", [ws, personId, bare]),
  );
  return { ws, tx, ctx, member, personId, visitor, ids, eventId };
}

test("loadStitch reads the sources, the facts with their AI purpose and model, the card, the receipts and the gate (CR1-R33.2, CR1-R35.3)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await boardFixture(pool);
    const rec = await loadStitch(f.tx.client, f.ws, f.personId);
    assert.ok(rec);
    assert.equal(rec.name, "Rohan Mehta");
    assert.equal(rec.items.length, 1);
    assert.equal(rec.items[0]!.rawRef, "lines:200-203");
    const byKind = Object.fromEntries(rec.facts.map((x) => [x.kind, [x.aiPurpose, x.aiModel]]));
    assert.deepEqual(byKind.price, ["chat_extract", "anthropic.example-v1"]);
    assert.deepEqual(byKind.phone, [null, null], "a rule-made fact names no purpose or model");
    assert.deepEqual(byKind.promise_due, ["chat_extract", "simulator"], "promise_due takes its promise's provenance");
    assert.equal(rec.card?.captureId, f.ids.capture);
    assert.equal(rec.card?.hasPhoto, true);
    assert.equal(rec.card?.card?.title?.value, "Purchase Manager");
    assert.equal(rec.receipts.length, 1);
    assert.equal(rec.receipts[0]!.eventName, "Mumbai Expo");
    assert.ok((rec.receipts[0]!.grantedSeq ?? 0) >= 1);
    assert.equal(rec.gate.decisions.find((d) => d.channel === "whatsapp")?.allowed, true);

    const v = stitchView(rec, { role: "owner", demo: false });
    assert.deepEqual(v.sources.map((s) => s.kind), ["card", "whatsapp", "booth_receipt"]);
    assert.equal(v.sources[1]!.label, "WhatsApp export, line 202");
    assert.equal(v.gate.open, true);
    assert.equal(v.gateTest, null, "a real workspace shows no gate test button");
    const price = v.facts.find((x) => x.label === "Quoted price")!;
    assert.equal(price.pill, "WhatsApp L202");
    assert.equal(price.provenance, "Read by chat_extract (model anthropic.example-v1)");
    assert.ok(v.facts.some((x) => x.label === "Role" && x.cardField === "title:0"));

    // Another workspace sees nothing of this person.
    const other = await newWorkspace(pool);
    assert.equal(await loadStitch(f.tx.client, other, f.personId), null);

    // The Audit lens: the live check passes, and the person's audit rows are read masked.
    const verifier = createLedgerVerifier({ store: createPgConsentStore(f.tx.client), keys });
    const audit = await loadStitchAudit(f.tx.client, f.ws, rec.joinedIds, () => verifier.verifyStored({ workspaceId: f.ws }));
    assert.deepEqual(audit.verify, { ok: true });
    assert.ok(audit.rows.some((r) => r.action === "person.create_from_visitor_form"));
    const lens = auditLensView(rec, audit, v);
    assert.match(lens.rows.find((r) => r.term === "Ledger")!.detail, /SHA-256 intact/);
  } finally {
    await pool.end();
  }
});

test("unstitch restores both people, writes one masked audit row, and keeps them apart on a later resolve (CR1-R34a.1, AC-R8.3)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool, "unstitch-test");
    const member = await memberOf(pool, ws);
    const tx = createPgTx(pool as unknown as PgPool);
    const ctx = { workspaceId: ws, clockOffsetDays: 0 };
    const email = `asha.${randomUUID().slice(0, 8)}@example.test`;
    const items: SourceItem[] = [
      { id: "s1", name: "Asha Rao", email },
      { id: "s2", name: "Asha Rao", email: email.toUpperCase() },
    ];
    const resolver = createIdentityResolver({ store: createPgIdentityStore(tx.client) });
    const merged = await resolver.resolve(items, ctx);
    assert.equal(merged.merges.length, 1);
    const mergeId = identityUuid(ws, merged.merges[0]!.id);
    const survivor = identityUuid(ws, merged.merges[0]!.survivorId);
    const listed = async () => (await rows(tx, ws, `SELECT p.id FROM people p WHERE p.workspace_id = $1::uuid AND ${LISTED_PERSON_SQL} ORDER BY p.id`, [ws])).map((r) => String(r.id));
    assert.equal((await listed()).length, 1);
    assert.equal(mergeHistoryRows(await loadMerges(tx.client, ws)).length, 1, "the Review page lists the merge with Undo");

    assert.deepEqual(await unstitchMerge(tx.client, ctx, member, "01936a1e-0000-7000-8000-0000000000ff", mergeId), { ok: false, code: "gone" }, "the merge must belong to the person in the URL");
    assert.deepEqual(await unstitchMerge(tx.client, ctx, member, survivor, mergeId), { ok: true });
    assert.equal((await listed()).length, 2, "both people are back");
    assert.deepEqual(await unstitchMerge(tx.client, ctx, member, survivor, mergeId), { ok: false, code: "done" });

    const audit = await rows(tx, ws, "SELECT actor, action, entity, entity_id, before, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'person.unstitch'", [ws]);
    assert.equal(audit.length, 1, "exactly one audit row");
    assert.equal(audit[0]!.entity_id, mergeId);
    assert.equal(audit[0]!.actor, member);
    assert.ok(!JSON.stringify(audit).toLowerCase().includes(email), "the matched address is never in the audit row");
    const merges = await rows(tx, ws, "SELECT status FROM merges WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, mergeId]);
    assert.equal(merges[0]!.status, "undone");
    assert.equal(mergeHistoryRows(await loadMerges(tx.client, ws)).length, 0);

    // Keep-apart: a later import with a third item on the same address joins one side, never both.
    const again = await resolver.resolve([...items, { id: "s3", name: "Asha Rao", email }], ctx);
    assert.equal(again.people.length, 2);
    assert.ok(again.people.every((p) => !(p.sourceItemIds.includes("s1") && p.sourceItemIds.includes("s2"))));
    assert.equal((await listed()).length, 2);
  } finally {
    await pool.end();
  }
});

test("the gate test answers 403 outside a demo copy and changes nothing (CR1-R33.5)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await boardFixture(pool, { demo: false });
    const before = await rows(f.tx, f.ws, "SELECT count(*)::int AS n FROM consent_events WHERE workspace_id = $1::uuid", [f.ws]);
    const r = await gateTestAction(createGateTestDeps(f.tx, keys, f.ctx, f.member), { personId: f.personId, action: "block" });
    assert.equal(r.status, 403);
    const after = await rows(f.tx, f.ws, "SELECT count(*)::int AS n FROM consent_events WHERE workspace_id = $1::uuid", [f.ws]);
    assert.equal(after[0]!.n, before[0]!.n);
  } finally {
    await pool.end();
  }
});

test("in a demo copy the gate test withdraws through the receipt, then records a new staff consent; the ledger stays valid", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await boardFixture(pool, { demo: true });
    const deps = createGateTestDeps(f.tx, keys, f.ctx, f.member);
    const gate = createConsentGate({ store: createPgConsentStore(f.tx.client) });
    const allowed = async () => (await gate.allow({ personId: f.personId, purpose: "follow_up", channel: "whatsapp" }, f.ctx)).allowed;
    assert.equal(await allowed(), true);

    assert.deepEqual(await gateTestAction(deps, { personId: f.personId, action: "block" }), { status: 303, location: `/people/${f.personId}?gate=blocked` });
    assert.equal(await allowed(), false);
    assert.deepEqual(await livePurposes(createPgConsentStore(f.tx.client), f.ws, f.personId), []);
    const person = await rows(f.tx, f.ws, "SELECT status FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [f.ws, f.personId]);
    assert.equal(person[0]!.status, "active", "the person stays listed, so the blocked board can be seen");
    assert.deepEqual(await gateTestAction(deps, { personId: f.personId, action: "block" }), { status: 303, location: `/people/${f.personId}?error=gate_nothing` });
    const blocked = stitchView((await loadStitch(f.tx.client, f.ws, f.personId))!, { role: "owner", demo: true });
    assert.equal(blocked.gate.synapseLabel, "Gate blocked");
    assert.deepEqual(blocked.gateTest, { action: "restore", label: "Record new consent (demo)" });

    assert.deepEqual(await gateTestAction(deps, { personId: f.personId, action: "restore" }), { status: 303, location: `/people/${f.personId}?gate=restored` });
    assert.equal(await allowed(), true);
    const fresh = await rows(f.tx, f.ws, "SELECT method, basis, purpose, evidence_ref FROM consent_receipts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND method = 'staff_verbal'", [f.ws, f.personId]);
    assert.deepEqual(fresh.map((r) => [r.method, r.basis, r.purpose, r.evidence_ref]).sort(), [
      ["staff_verbal", "consent", "follow_up", DEMO_RECONSENT_NOTE],
      ["staff_verbal", "consent", "follow_up", DEMO_RECONSENT_NOTE],
    ], "one per channel the person can be reached on");
    assert.deepEqual(await gateTestAction(deps, { personId: f.personId, action: "restore" }), { status: 303, location: `/people/${f.personId}?error=gate_open` });
    const verified = await createLedgerVerifier({ store: createPgConsentStore(f.tx.client), keys }).verifyStored({ workspaceId: f.ws });
    assert.equal(verified.ok, true, "the ledger still verifies after block and restore");
    const audit = await rows(f.tx, f.ws, "SELECT action FROM audit_log WHERE workspace_id = $1::uuid AND action IN ('person.withdraw', 'consent.demo_reconsent') ORDER BY created_at, id", [f.ws]);
    assert.deepEqual(audit.map((r) => r.action), ["person.withdraw", "consent.demo_reconsent"]);
  } finally {
    await pool.end();
  }
});
