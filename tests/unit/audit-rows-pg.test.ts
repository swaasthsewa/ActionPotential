// Postgres tests for task 3.1 (CR-S03): every Draft and Person change writes exactly one masked audit_log row, in the same
// transaction as the change. CR1-R3.1, CR1-R3.2, CR1-R3.3, CR1-P3, AC-R26.5.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app).
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool, type PgTx } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { createPgAuditWriter } from "../../src/platform/audit/index.ts";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { createLedger } from "../../src/modules/consent/ledger/index.ts";
import { createReceiptSigner } from "../../src/modules/consent/receipt/index.ts";
import { createBasisRecorder } from "../../src/modules/consent/gate/basis.ts";
import { createConsentGate, type ConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createDraftService, createWithdrawalService, type DraftDeps } from "../../src/modules/drafts/index.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { createPgPersonDirectory } from "../../src/modules/identity/pg-store.ts";
import { createPgPersonWriter } from "../../src/views/public-store.ts";
import { asRole, newWorkspace, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";

const MASTER = "test-master-key-for-audit-rows-0001";

interface Fixture {
  ws: string;
  tx: PgTx;
  ctx: { workspaceId: string; clockOffsetDays: number };
  member: string;
  personId: string;
  visitor: { name: string; organisation: string; phone: string; email: string };
  deps: (over?: Partial<DraftDeps>) => DraftDeps;
}

/** A workspace with one visitor who agreed to follow-ups by email and WhatsApp, made through the PersonWriter. */
async function fixture(pool: Pool): Promise<Fixture> {
  const ws = await newWorkspace(pool, "audit-rows");
  const tx = createPgTx(pool as unknown as PgPool);
  const ctx = { workspaceId: ws, clockOffsetDays: 0 };
  const consent = createPgConsentStore(tx.client);
  const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys: createKeyService(MASTER), signingKeyId: "k1" }), ledger: createLedger({ store: consent }), store: consent });
  const tag = randomUUID().slice(0, 8);
  const visitor = { name: `Asha Auditvisitor ${tag}`, organisation: `Rao Audit Traders ${tag}`, phone: "+919999901234", email: `asha.${tag}@example.test` };
  const personId = await tx.runner.run(ws, async () => {
    const id = await createPgPersonWriter(tx.client).ensure(ws, visitor, { via: "visitor_form", ctx });
    await recorder.recordSelfQr(
      { personId: id, noticeVersion: "v1", personal: { name: visitor.name, email: visitor.email, phone: visitor.phone }, ticks: [{ purpose: "follow_up", channel: "email" }, { purpose: "follow_up", channel: "whatsapp" }] },
      ctx,
    );
    return id;
  });
  // drafts.approved_by references members, so the approver is a real member row.
  const member = (await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'staff') RETURNING id", [ws]))).rows[0].id as string;
  const deps = (over: Partial<DraftDeps> = {}): DraftDeps => ({
    actor: member,
    gate: createConsentGate({ store: consent }),
    store: createPgDraftStore(tx.client),
    people: createPgPersonDirectory(tx.client),
    consent,
    senderIdentity: async () => "Audit Test Business",
    receiptLink: async () => "https://example.test/c/r/audit",
    ...over,
  });
  return { ws, tx, ctx, member, personId, visitor, deps };
}

const auditRows = (f: Fixture): Promise<Row[]> =>
  withWorkspace(f.tx.client, f.ws, async (q) =>
    ((await q.query("SELECT actor, action, entity, entity_id, before, after FROM audit_log WHERE workspace_id = $1::uuid ORDER BY created_at, id", [f.ws])) as { rows: Row[] }).rows,
  );

const count = (f: Fixture, sql: string, params: unknown[]): Promise<number> =>
  withWorkspace(f.tx.client, f.ws, async (q) => Number(((await q.query(sql, params)) as { rows: Row[] }).rows[0].n));

const denyAll: ConsentGate = { allow: async () => ({ allowed: false, reason: "no consent receipt for this purpose" }) };

test("each draft and person change writes exactly one masked audit row (CR1-P3)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const drafts = createDraftService(f.deps());
    const BODY = "Thank you for visiting our stall, Asha. Here are the prices we spoke about.";
    const EDITED = "Thank you for visiting, Asha. The revised prices are attached below.";

    const a = await drafts.create({ personId: f.personId, purpose: "follow_up", channel: "whatsapp", body: BODY }, f.ctx);
    assert.equal(a.status, "waiting");
    assert.ok((await drafts.edit(a.id, { body: EDITED }, f.ctx)).ok);
    assert.ok((await drafts.approve(a.id, f.member, f.ctx)).ok);
    assert.ok((await drafts.handOver(a.id, f.ctx)).ok);

    const b = await drafts.create({ personId: f.personId, purpose: "follow_up", channel: "email", body: BODY, subject: "Prices from the stall" }, f.ctx);
    assert.equal((await drafts.skip(b.id, f.ctx)).status, "skipped");

    // The gate says no at approve time, so the service blocks the draft.
    const d = await drafts.create({ personId: f.personId, purpose: "follow_up", channel: "email", body: BODY }, f.ctx);
    const blocked = await createDraftService(f.deps({ gate: denyAll })).approve(d.id, f.member, f.ctx);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.draft.status, "blocked");

    // Withdrawing everything blocks the open draft, sets the status and records the withdrawal.
    const e = await drafts.create({ personId: f.personId, purpose: "follow_up", channel: "email", body: BODY }, f.ctx);
    const consent = createPgConsentStore(f.tx.client);
    const withdrawal = createWithdrawalService({
      recorder: createBasisRecorder({ signer: createReceiptSigner({ keys: createKeyService(MASTER), signingKeyId: "withdrawal" }), ledger: createLedger({ store: consent }), store: consent }),
      consent,
      store: createPgDraftStore(f.tx.client),
      people: createPgPersonDirectory(f.tx.client),
      tx: f.tx.runner,
      audit: createPgAuditWriter(f.tx.client),
    });
    const visitorActor = `person:${f.personId}`;
    const w = await withdrawal.withdraw({ personId: f.personId, purpose: "all", actor: visitorActor }, f.ctx);
    assert.deepEqual(w.blockedDraftIds, [e.id]);

    // The visitor sends the form again (CR-02 W3-C8, CR2-R34.1): the PersonWriter never re-activates them. A new person and a
    // pending match for /review, one creation row naming the match; the withdrawn person keeps their status.
    const again = await createPgPersonWriter(f.tx.client).ensure(f.ws, f.visitor, { via: "visitor_form", ctx: f.ctx });
    assert.notEqual(again, f.personId);

    const rows = await auditRows(f);
    const got = rows.map((r) => `${String(r.action)} ${String(r.entity_id)}`).sort();
    const want = [
      `person.create_from_visitor_form ${f.personId}`,
      `draft.create ${a.id}`,
      `draft.edit ${a.id}`,
      `draft.approve ${a.id}`,
      `draft.hand_over ${a.id}`,
      `draft.create ${b.id}`,
      `draft.skip ${b.id}`,
      `draft.create ${d.id}`,
      `draft.block ${d.id}`,
      `draft.create ${e.id}`,
      `draft.block ${e.id}`,
      `person.status_change ${f.personId}`,
      `person.withdraw ${f.personId}`,
      `person.create_from_visitor_form ${again}`,
    ].sort();
    assert.deepEqual(got, want, "one row per action, nothing more");

    const row = (action: string, id: string): Row[] => rows.filter((r) => r.action === action && r.entity_id === id);
    assert.equal(row("draft.approve", a.id)[0].actor, f.member);
    assert.deepEqual(row("draft.approve", a.id)[0].before, { status: "waiting" });
    assert.equal((row("draft.hand_over", a.id)[0].after as Row).status, "handed_over");
    assert.equal((row("draft.block", d.id)[0].after as Row).reason, "no consent receipt for this purpose");
    assert.equal(row("draft.block", e.id)[0].actor, visitorActor, "the withdrawal's blocks name the visitor");
    assert.equal(row("person.create_from_visitor_form", f.personId)[0].actor, visitorActor);
    assert.deepEqual(
      row("person.status_change", f.personId).map((r) => [r.actor, (r.before as Row).status, (r.after as Row).status]),
      [[visitorActor, "active", "withdrawn"]],
    );
    assert.deepEqual(
      [(row("person.create_from_visitor_form", again)[0].after as Row).possible_match, (row("person.create_from_visitor_form", again)[0].after as Row).match_kinds],
      [f.personId, ["email", "phone"]],
    );
    assert.deepEqual((row("person.withdraw", f.personId)[0].after as Row).withdrawn, ["follow_up"]);
    assert.ok(rows.every((r) => r.entity === "draft" || r.entity === "person"));

    // CR1-R3.3: no personal value in clear, and no message text.
    const text = JSON.stringify(rows);
    for (const secret of [f.visitor.name, "Asha", f.visitor.organisation, f.visitor.email, f.visitor.phone, "9999901234", BODY, EDITED, "Prices from the stall", "Audit Test Business"]) {
      assert.ok(!text.includes(secret), `the audit rows must not hold "${secret}"`);
    }
  } finally {
    await pool.end();
  }
});

test("a change rolled back after its audit row leaves neither, and a lost race writes no row", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool);
    const draftId = randomUUID();
    const drafts = createDraftService(f.deps({ newId: () => draftId }));
    const byId = "SELECT count(*) AS n FROM audit_log WHERE workspace_id = $1::uuid AND entity_id = $2";

    await assert.rejects(
      f.tx.runner.run(f.ws, async () => {
        await drafts.create({ personId: f.personId, purpose: "follow_up", channel: "email", body: "Hello again" }, f.ctx);
        assert.equal(await count(f, byId, [f.ws, draftId]), 1, "the row is written inside the transaction");
        throw new Error("the request failed after the draft was written");
      }),
      /request failed/,
    );
    assert.equal(await count(f, "SELECT count(*) AS n FROM drafts WHERE workspace_id = $1::uuid AND id = $2::uuid", [f.ws, draftId]), 0);
    assert.equal(await count(f, byId, [f.ws, draftId]), 0, "no audit row is left for a rolled-back draft");

    const statusRows = "SELECT count(*) AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'person.status_change'";
    await assert.rejects(
      f.tx.runner.run(f.ws, async () => {
        await createPgPersonDirectory(f.tx.client).setStatus(f.ws, f.personId, "withdrawn", { actor: f.member, ctx: f.ctx });
        throw new Error("the withdrawal failed after the status change");
      }),
      /withdrawal failed/,
    );
    assert.equal(await count(f, statusRows, [f.ws]), 0);
    assert.equal(await count(f, "SELECT count(*) AS n FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid AND status = 'active'", [f.ws, f.personId]), 1);

    const email = `rolled.${randomUUID().slice(0, 8)}@example.test`;
    await assert.rejects(
      f.tx.runner.run(f.ws, async () => {
        await createPgPersonWriter(f.tx.client).ensure(f.ws, { name: "Rolled Back Visitor", organisation: null, phone: null, email }, { via: "visitor_form", ctx: f.ctx });
        throw new Error("the receipt could not be signed");
      }),
      /could not be signed/,
    );
    assert.equal(await count(f, "SELECT count(*) AS n FROM audit_log WHERE workspace_id = $1::uuid AND action LIKE 'person.create%'", [f.ws]), 1, "only the fixture's visitor");

    // A compare-and-set that loses writes nothing and records nothing.
    const kept = await createDraftService(f.deps()).create({ personId: f.personId, purpose: "follow_up", channel: "email", body: "Hello" }, f.ctx);
    const store = createPgDraftStore(f.tx.client);
    assert.equal(await store.saveIf({ ...kept, status: "approved", approvedBy: f.member }, "approved", { actor: f.member, ctx: f.ctx, action: "draft.approve" }), false);
    assert.equal(await count(f, byId, [f.ws, kept.id]), 1, "only its draft.create row");
  } finally {
    await pool.end();
  }
});
