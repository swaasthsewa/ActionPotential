// Migration 0040 against Postgres (CR-02 tasks W2-J5 and W2-J6; CR2-R30.1, CR2-R30.2, CR2-R30.3, CR1-P12). Skips unless
// AP_TEST_DATABASE_URL is set (migrations up to 0040 applied).
//   * ops_set_live, run as ap_ops through src/ops/pg-store.ts: Go live and Return to sandbox each write exactly one ops_audit
//     row, one go_live_events row and one audit_log row of the workspace (no reason text in either audit row), and set sandbox
//     and live_since. Refused, with nothing written: a demo copy, open checks (no grievance contact or no plan), a blank reason,
//     the same direction twice, a disabled operator.
//   * ap_ops has no direct UPDATE (or any grant) on workspaces; ap_app cannot change sandbox or live_since; go_live_events is
//     append-only.
//   * workspace_own_identifiers through src/ops/own-workspace-pg.ts as ap_app: add (normalised, unique, audited), remove
//     (audited), the contract's lists through configureOwnWorkspace, the Go live facts, and forced RLS between workspaces.
// DATA LEFT BEHIND: the test workspaces and operators, as in the other Postgres tests (audit_log and ops_audit are append-only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createOpsPgStore } from "../../src/ops/pg-store.ts";
import { createPgOwnWorkspaceStore } from "../../src/ops/own-workspace-pg.ts";
import { configureOwnWorkspace } from "../../src/ops/workspace-reads.ts";
import { goLiveStatus, ownIdentifiers } from "../../src/ops/contracts.ts";
import { asRole, hasCode, openPool, skip, type Pool } from "./pg-helpers.ts";
import { BOX, HASH } from "./ops-pg-fixtures.ts";

interface Ctx {
  admin: Pool;
  app: Pool;
  ops: Pool;
  client: TxClient;
}

async function open(): Promise<Ctx> {
  const admin = await openPool(undefined, 6);
  const app = await openPool("ap_app", 6);
  const ops = await openPool("ap_ops", 4);
  const client: TxClient = { query: () => Promise.reject(new Error("unscoped")), scoped: createPgTx(app as unknown as PgPool).client.scoped };
  return { admin, app, ops, client };
}
const close = async (c: Ctx): Promise<void> => {
  await Promise.all([c.app.end(), c.ops.end(), c.admin.end()]);
};

async function workspace(c: Ctx, opts: { grievance?: string | null; demo?: boolean } = {}): Promise<string> {
  const ws = randomUUID();
  await asRole(c.admin, "ap_app", ws, (q) =>
    q("INSERT INTO workspaces (id, name, signing_key_id, grievance_contact, demo_expires_at) VALUES ($1::uuid, 'Go live fixture', 'k1', $2, $3::timestamptz)", [
      ws,
      opts.grievance === undefined ? "grievance@example.com" : opts.grievance,
      opts.demo ? "2099-01-01T00:00:00Z" : null,
    ]),
  );
  return ws;
}

async function operator(c: Ctx, disabled = false): Promise<string> {
  return asRole(c.admin, "ap_ops", null, async (q) =>
    String((await q("INSERT INTO operators (email, password_hash, totp_secret_box, disabled) VALUES ($1, $2, $3, $4) RETURNING id", [`ops-${randomUUID().slice(0, 8)}@example.com`, HASH, BOX, disabled])).rows[0]?.id),
  );
}

/** The published Demo plan (0036), assigned as an operator would. */
const assignPlan = async (c: Ctx, ws: string, op: string): Promise<void> => {
  const r = await createOpsPgStore({ query: (sql, params) => c.ops.query(sql, params) }).assignPlan(ws, "demo", op);
  assert.ok(r.ok, "the Demo plan is assigned");
};

const opsStore = (c: Ctx) => createOpsPgStore({ query: (sql, params) => c.ops.query(sql, params) });

async function counts(c: Ctx, ws: string, op: string): Promise<{ ops: number; events: number; audit: number }> {
  const n = async (sql: string, p: unknown[]) => Number((await c.admin.query(sql, p)).rows[0]?.n ?? 0);
  return {
    ops: await n("SELECT count(*)::int AS n FROM ops_audit WHERE operator_id = $1::uuid AND target_id = $2", [op, ws]),
    events: await n("SELECT count(*)::int AS n FROM go_live_events WHERE workspace_id = $1::uuid", [ws]),
    audit: await n("SELECT count(*)::int AS n FROM audit_log WHERE workspace_id = $1::uuid AND action LIKE 'workspace.%'", [ws]),
  };
}

const wsRow = async (c: Ctx, ws: string) => (await c.admin.query("SELECT sandbox, live_since FROM workspaces WHERE id = $1::uuid", [ws])).rows[0];

test("CR2-R30.1, CR1-P12: Go live and Return to sandbox each write one ops_audit, one go_live_events and one audit_log row", { skip }, async () => {
  const c = await open();
  try {
    const ws = await workspace(c);
    const op = await operator(c);
    await assignPlan(c, ws, op);
    const store = opsStore(c);
    const facts = (await store.goLiveFacts()).find((f) => f.workspaceId === ws);
    assert.deepEqual(facts, { workspaceId: ws, sandbox: true, demo: false, liveSince: null, grievanceContactSet: true, planCode: "demo" });

    const before = await counts(c, ws, op);
    const up = await store.setLive(ws, true, "  Checks met; owner asked.  ", op);
    assert.ok(up.ok);
    assert.deepEqual(await counts(c, ws, op), { ops: before.ops + 1, events: 1, audit: 1 });
    const live = await wsRow(c, ws);
    assert.equal(live?.sandbox, false);
    assert.ok(live?.live_since instanceof Date);

    const ev = (await c.admin.query("SELECT id, action, reason, operator_id FROM go_live_events WHERE workspace_id = $1::uuid", [ws])).rows[0];
    assert.deepEqual({ ...ev, id: undefined }, { id: undefined, action: "live", reason: "Checks met; owner asked.", operator_id: op });
    assert.equal(ev?.id, up.ok ? up.value.eventId : null);
    const oa = (await c.admin.query("SELECT action, target_kind, before, after FROM ops_audit WHERE operator_id = $1::uuid AND action LIKE 'workspace_%'", [op])).rows;
    assert.equal(oa.length, 1);
    assert.equal(oa[0]?.action, "workspace_went_live");
    assert.equal(oa[0]?.target_kind, "workspace");
    assert.deepEqual(oa[0]?.before, { sandbox: true, live_since: null });
    const al = (await c.admin.query("SELECT actor, action, entity, entity_id, before, after FROM audit_log WHERE workspace_id = $1::uuid AND action LIKE 'workspace.%'", [ws])).rows[0];
    assert.deepEqual({ ...al, after: undefined }, { actor: `operator:${op}`, action: "workspace.go_live", entity: "workspace", entity_id: ws, before: { sandbox: true }, after: undefined });
    assert.equal((al?.after as { reason?: unknown }).reason, true);
    // Neither audit row holds the reason's text.
    assert.ok(!JSON.stringify([oa, al]).includes("owner asked"));

    // The owner's view (ap_app) shows it, and the contract reads the same facts.
    const own = createPgOwnWorkspaceStore(c.client);
    assert.equal((await own.lastGoLiveEvent(ws))?.action, "live");
    configureOwnWorkspace(async () => own);
    try {
      const s = await goLiveStatus(ws);
      assert.equal(s.live, true);
      assert.ok(s.liveSince !== null);
    } finally {
      configureOwnWorkspace(null);
    }

    // Same direction twice is refused and writes nothing.
    assert.deepEqual(await store.setLive(ws, true, "again", op), { ok: false, reason: "already_live" });
    assert.deepEqual(await counts(c, ws, op), { ops: before.ops + 1, events: 1, audit: 1 });

    const down = await store.setLive(ws, false, "Owner asked to pause.", op);
    assert.ok(down.ok);
    assert.deepEqual(await counts(c, ws, op), { ops: before.ops + 2, events: 2, audit: 2 });
    assert.deepEqual(await wsRow(c, ws), { sandbox: true, live_since: null });
    assert.deepEqual(await store.setLive(ws, false, "again", op), { ok: false, reason: "already_sandbox" });
    assert.equal((await own.lastGoLiveEvent(ws))?.action, "sandbox");
  } finally {
    await close(c);
  }
});

test("CR2-R30.1: demo copies, open checks, a blank reason and a disabled operator are refused, and nothing is written", { skip }, async () => {
  const c = await open();
  try {
    const op = await operator(c);
    const store = opsStore(c);
    const demo = await workspace(c, { demo: true });
    assert.deepEqual(await store.setLive(demo, true, "Try a demo copy.", op), { ok: false, reason: "demo_copy" });
    assert.deepEqual(await store.setLive(demo, false, "Try a demo copy.", op), { ok: false, reason: "demo_copy" });
    assert.deepEqual(await counts(c, demo, op), { ops: 0, events: 0, audit: 0 });
    assert.equal((await wsRow(c, demo))?.sandbox, true);

    const noPlan = await workspace(c);
    assert.deepEqual(await store.setLive(noPlan, true, "No plan yet.", op), { ok: false, reason: "checks_open" });
    const noContact = await workspace(c, { grievance: "   " });
    await assignPlan(c, noContact, op);
    assert.deepEqual(await store.setLive(noContact, true, "No contact yet.", op), { ok: false, reason: "checks_open" });
    for (const ws of [noPlan, noContact]) assert.deepEqual(await counts(c, ws, op), { ops: ws === noContact ? 1 : 0, events: 0, audit: 0 });

    const ready = await workspace(c);
    await assignPlan(c, ready, op);
    assert.deepEqual(await store.setLive(ready, true, "   ", op), { ok: false, reason: "bad_reason" });
    // Straight to the function, past the store's own check.
    await assert.rejects(c.ops.query("SELECT ops_set_live($1::uuid, true, '  ', $2::uuid)", [ready, op]), (e: unknown) => (e as { hint?: string }).hint === "bad_reason");
    await assert.rejects(c.ops.query("SELECT ops_set_live($1::uuid, NULL, 'r', $2::uuid)", [ready, op]), (e: unknown) => (e as { hint?: string }).hint === "invalid");
    const off = await operator(c, true);
    assert.deepEqual(await store.setLive(ready, true, "Disabled operator.", off), { ok: false, reason: "not_operator" });
    assert.deepEqual(await store.setLive(randomUUID(), true, "No such workspace.", op), { ok: false, reason: "no_workspace" });
    assert.deepEqual(await counts(c, ready, op), { ops: 1, events: 0, audit: 0 }, "only the plan assignment");
    assert.equal((await wsRow(c, ready))?.sandbox, true);
  } finally {
    await close(c);
  }
});

test("CR2-R30.1: ap_ops has no direct UPDATE on workspaces; ap_app cannot change sandbox or live_since; go_live_events is append-only", { skip }, async () => {
  const c = await open();
  try {
    for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      const can = (await c.admin.query("SELECT has_table_privilege('ap_ops', 'workspaces', $1) AS can", [priv])).rows[0]?.can;
      assert.equal(can, false, `ap_ops ${priv} workspaces`);
    }
    for (const col of ["sandbox", "live_since"]) {
      const can = (await c.admin.query("SELECT has_column_privilege('ap_ops', 'workspaces', $1, 'UPDATE') AS can", [col])).rows[0]?.can;
      assert.equal(can, false, `ap_ops UPDATE workspaces.${col}`);
    }
    const ws = await workspace(c);
    await assert.rejects(asRole(c.admin, "ap_ops", null, (q) => q("UPDATE workspaces SET sandbox = false WHERE id = $1::uuid", [ws])), hasCode("42501"));
    // ap_app may update its own row, but not these two columns (workspaces_live_guard).
    await assert.rejects(asRole(c.admin, "ap_app", ws, (q) => q("UPDATE workspaces SET sandbox = false WHERE id = $1::uuid", [ws])), hasCode("42501"));
    await assert.rejects(asRole(c.admin, "ap_app", ws, (q) => q("UPDATE workspaces SET live_since = now() WHERE id = $1::uuid", [ws])), hasCode("42501"));
    await asRole(c.admin, "ap_app", ws, (q) => q("UPDATE workspaces SET name = 'Renamed fixture' WHERE id = $1::uuid", [ws]));
    const fresh = randomUUID();
    await assert.rejects(
      asRole(c.admin, "ap_app", fresh, (q) => q("INSERT INTO workspaces (id, name, signing_key_id, sandbox, live_since) VALUES ($1::uuid, 'x', 'k1', false, now())", [fresh])),
      hasCode("42501"),
    );

    const op = await operator(c);
    await assignPlan(c, ws, op);
    assert.ok((await opsStore(c).setLive(ws, true, "For the append-only check.", op)).ok);
    await assert.rejects(c.admin.query("UPDATE go_live_events SET reason = 'changed' WHERE workspace_id = $1::uuid", [ws]), hasCode("23000"));
    await assert.rejects(c.admin.query("DELETE FROM go_live_events WHERE workspace_id = $1::uuid", [ws]), hasCode("23000"));
    await assert.rejects(asRole(c.admin, "ap_app", ws, (q) => q("INSERT INTO go_live_events (workspace_id, action, reason, operator_id) VALUES ($1::uuid, 'live', 'x', $2::uuid)", [ws, op])), hasCode("42501"));
    // A workspace's own reads see only its own events.
    const other = await workspace(c);
    const seen = await asRole(c.admin, "ap_app", other, async (q) => (await q("SELECT count(*)::int AS n FROM go_live_events WHERE workspace_id = $1::uuid", [ws])).rows[0]?.n);
    assert.equal(seen, 0);
  } finally {
    await close(c);
  }
});

test("CR2-R30.3: own identifiers are added normalised and unique, removed, audited, read by the contract and kept per workspace", { skip }, async () => {
  const c = await open();
  try {
    const ws = await workspace(c);
    const other = await workspace(c);
    const member = randomUUID();
    const store = createPgOwnWorkspaceStore(c.client);
    const phone = await store.addOwn(ws, member, "phone", "+919999901001");
    assert.ok(phone.ok);
    assert.ok((await store.addOwn(ws, member, "email", "sales@example.com")).ok);
    assert.ok((await store.addOwn(ws, member, "gstin", "27AAAAA0000A1Z5")).ok);
    assert.ok((await store.addOwn(ws, member, "sku", "KIT-500")).ok);
    assert.deepEqual(await store.addOwn(ws, member, "phone", "+919999901001"), { ok: false, code: "duplicate" });
    // The same value in another workspace is its own row.
    assert.ok((await store.addOwn(other, member, "phone", "+919999901001")).ok);

    assert.deepEqual(await store.ownIdentifiers(ws), { phones: ["+919999901001"], emails: ["sales@example.com"], gstins: ["27AAAAA0000A1Z5"], skus: ["KIT-500"] });
    configureOwnWorkspace(async () => store);
    try {
      assert.deepEqual((await ownIdentifiers(other)).phones, ["+919999901001"]);
      assert.deepEqual((await ownIdentifiers(other)).skus, []);
    } finally {
      configureOwnWorkspace(null);
    }

    // The table refuses a value the parser would never produce.
    await assert.rejects(asRole(c.admin, "ap_app", ws, (q) => q("INSERT INTO workspace_own_identifiers (workspace_id, kind, value_normalised) VALUES ($1::uuid, 'gstin', 'nope')", [ws])), hasCode("23514"));
    await assert.rejects(asRole(c.admin, "ap_app", ws, (q) => q("INSERT INTO workspace_own_identifiers (workspace_id, kind, value_normalised) VALUES ($1::uuid, 'email', 'Sales@Example.com')", [ws])), hasCode("23514"));
    // Forced RLS: a workspace cannot write or remove another's rows.
    await assert.rejects(asRole(c.admin, "ap_app", ws, (q) => q("INSERT INTO workspace_own_identifiers (workspace_id, kind, value_normalised) VALUES ($1::uuid, 'sku', 'X1')", [other])), hasCode("42501"));
    assert.ok(phone.ok);
    assert.deepEqual(await store.removeOwn(other, member, phone.id), { ok: false, code: "not_found" });

    assert.deepEqual(await store.removeOwn(ws, member, phone.id), { ok: true });
    assert.deepEqual((await store.ownIdentifiers(ws)).phones, []);
    assert.deepEqual(await store.removeOwn(ws, member, phone.id), { ok: false, code: "not_found" });

    const audit = (await c.admin.query("SELECT actor, action, entity, before, after FROM audit_log WHERE workspace_id = $1::uuid AND entity = 'own_identifier' ORDER BY created_at, id", [ws])).rows;
    assert.deepEqual(audit.map((a) => a.action), ["own_identifier.add", "own_identifier.add", "own_identifier.add", "own_identifier.add", "own_identifier.remove"]);
    assert.ok(audit.every((a) => a.actor === member));
    assert.deepEqual(audit[0]?.after, { kind: "phone", length: 13 });
    assert.deepEqual(audit[4]?.before, { kind: "phone", length: 13 });
    assert.ok(!JSON.stringify(audit).includes("99999"), "no value in the audit rows");

    const facts = await store.goLiveFacts(ws);
    assert.deepEqual(facts, { sandbox: true, demo: false, liveSince: null, grievanceContactSet: true, planCode: null });
  } finally {
    await close(c);
  }
});
