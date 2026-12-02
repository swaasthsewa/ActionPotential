// CR1-R53.1 to CR1-R53.3, CR1-R53.5, CR1-P12 (CR-01 task 56.2) against Postgres: ops:add-operator and the operator session
// store, as role ap_ops. Each write writes exactly one ops_audit row (operator_added, signed_in, signed_out,
// operator_reset); a used TOTP step is refused again (compare and set); touch moves last_seen_at forward only.
// Skips unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: operators and ops_audit rows stay (ops_audit is append-only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { openPool, skip, type Pool } from "./pg-helpers.ts";
import { hashPassword, verifyPassword } from "../../src/platform/auth/password.ts";
import { addOperator, AddOperatorRefusal, type AddOperatorDeps } from "../../src/ops/add-operator.ts";
import { createOpsAuthStore, inOpsTransaction, type OpsAuthStore } from "../../src/ops/auth-store.ts";
import { openSecret } from "../../src/ops/secret-box.ts";
import { newOpsSession, OPS_HARD_LIMIT_MS } from "../../src/ops/session-rules.ts";
import { generateSecret, stepAt } from "../../src/ops/totp.ts";

const KEY = randomBytes(32);
const PASSWORD = "operator passphrase one";
const T = new Date(Date.UTC(2026, 11, 1, 9, 0, 0));

function deps(pool: Pool, email: string): AddOperatorDeps {
  return {
    allowedEmails: [email],
    totpKey: KEY,
    hash: (p) => hashPassword(p, { N: 1024, r: 8, p: 1 }),
    newSecret: generateSecret,
    transaction: (fn) => inOpsTransaction(pool, (q) => fn(q)),
  };
}

const store = (pool: Pool): OpsAuthStore => createOpsAuthStore(pool);
const auditOf = async (pool: Pool, operatorId: string) =>
  // Sorted by action: neither `at` (the test Clock for some rows, now() for others) nor a uuid_v7 id within one millisecond
  // gives the insertion order.
  (await pool.query("SELECT action, target_kind, target_id, before, after FROM ops_audit WHERE operator_id = $1::uuid ORDER BY action", [operatorId])).rows;
const byAction = (rows: Record<string, unknown>[], action: string) => rows.find((r) => r.action === action);

test("ops:add-operator writes the operator as ap_ops with a sealed secret and one operator_added row; a second run is refused", { skip }, async () => {
  const pool = await openPool("ap_ops");
  try {
    const email = `ops-${randomUUID().slice(0, 8)}@example.com`;
    const r = await addOperator(deps(pool, email), { email, resetPassword: false, resetTotp: false, readPassword: async () => PASSWORD });
    const row = (await pool.query("SELECT email, password_hash, totp_secret_box, totp_last_step, disabled FROM operators WHERE id = $1::uuid", [r.operatorId])).rows[0];
    assert.ok(row);
    assert.equal(row.email, email);
    assert.ok(await verifyPassword(PASSWORD, String(row.password_hash)));
    assert.equal(openSecret(KEY, String(row.totp_secret_box), email), r.setup?.secret);
    assert.equal(row.totp_last_step, null);
    assert.deepEqual(await auditOf(pool, r.operatorId), [{ action: "operator_added", target_kind: "operator", target_id: r.operatorId, before: null, after: { password: "set", totp: "set" } }]);
    await assert.rejects(
      addOperator(deps(pool, email), { email, resetPassword: false, resetTotp: false, readPassword: async () => PASSWORD }),
      (e: unknown) => e instanceof AddOperatorRefusal && e.code === "exists",
    );
    assert.equal((await auditOf(pool, r.operatorId)).length, 1, "a refused run writes nothing");
  } finally {
    await pool.end();
  }
});

test("a session: opened with the TOTP step and a signed_in row, refused on replay, touched forward, signed out with a signed_out row", { skip }, async () => {
  const pool = await openPool("ap_ops");
  try {
    const email = `ops-${randomUUID().slice(0, 8)}@example.com`;
    const { operatorId } = await addOperator(deps(pool, email), { email, resetPassword: false, resetTotp: false, readPassword: async () => PASSWORD });
    const s = store(pool);
    const op = await s.findOperator(email);
    assert.ok(op);
    assert.equal(op.id, operatorId);
    assert.equal(await s.findOperator(`no-${email}`), null);
    const step = stepAt(T.getTime());
    const a = newOpsSession();
    const opened = await s.openSession({ operatorId, tokenHash: a.tokenHash, step, now: T, expiresAt: new Date(T.getTime() + OPS_HARD_LIMIT_MS) });
    assert.ok(opened.ok);
    assert.equal((await s.findOperator(email))?.totpLastStep, step);
    // The same step again (a replayed code, or a parallel sign-in) opens nothing and writes no row.
    const b = newOpsSession();
    assert.deepEqual(await s.openSession({ operatorId, tokenHash: b.tokenHash, step, now: T, expiresAt: new Date(T.getTime() + OPS_HARD_LIMIT_MS) }), { ok: false, reason: "replayed" });
    assert.equal(await s.resolveSession(b.tokenHash), null);

    const rec = await s.resolveSession(a.tokenHash);
    assert.ok(rec);
    assert.equal(rec.sessionId, opened.sessionId);
    assert.equal(rec.email, email);
    assert.equal(rec.createdAt.getTime(), T.getTime());
    assert.equal(rec.expiresAt.getTime() - T.getTime(), OPS_HARD_LIMIT_MS);
    await s.touchSession(rec.sessionId, new Date(T.getTime() + 10 * 60_000));
    await s.touchSession(rec.sessionId, new Date(T.getTime() + 5 * 60_000));
    assert.equal((await s.resolveSession(a.tokenHash))?.lastSeenAt.getTime(), T.getTime() + 10 * 60_000, "last_seen_at never moves back");

    assert.equal(await s.signOut(a.tokenHash, new Date(T.getTime() + 11 * 60_000)), true);
    assert.equal(await s.resolveSession(a.tokenHash), null);
    assert.equal(await s.signOut(a.tokenHash, new Date(T.getTime() + 12 * 60_000)), false, "a second sign-out finds nothing");
    const audit = await auditOf(pool, operatorId);
    assert.deepEqual(audit.map((r) => r.action), ["operator_added", "signed_in", "signed_out"]);
    assert.deepEqual(byAction(audit, "signed_in"), { action: "signed_in", target_kind: "ops_session", target_id: opened.sessionId, before: null, after: { expires_at: new Date(T.getTime() + OPS_HARD_LIMIT_MS).toISOString() } });
    assert.equal(byAction(audit, "signed_out")?.target_id, opened.sessionId);
  } finally {
    await pool.end();
  }
});

test("an idle session closed by the guard is not audited; a disabled operator cannot open a session", { skip }, async () => {
  const pool = await openPool("ap_ops");
  try {
    const email = `ops-${randomUUID().slice(0, 8)}@example.com`;
    const { operatorId } = await addOperator(deps(pool, email), { email, resetPassword: false, resetTotp: false, readPassword: async () => PASSWORD });
    const s = store(pool);
    const a = newOpsSession();
    const opened = await s.openSession({ operatorId, tokenHash: a.tokenHash, step: stepAt(T.getTime()), now: T, expiresAt: new Date(T.getTime() + OPS_HARD_LIMIT_MS) });
    assert.ok(opened.ok);
    await s.closeSession(opened.sessionId, new Date(T.getTime() + 31 * 60_000));
    assert.equal(await s.resolveSession(a.tokenHash), null);
    assert.deepEqual((await auditOf(pool, operatorId)).map((r) => r.action), ["operator_added", "signed_in"]);
    // Disabling is done by hand on the server (there is no command for it); the store then refuses.
    await pool.query("UPDATE operators SET disabled = true WHERE id = $1::uuid", [operatorId]);
    const b = newOpsSession();
    assert.deepEqual(await s.openSession({ operatorId, tokenHash: b.tokenHash, step: stepAt(T.getTime()) + 5, now: T, expiresAt: new Date(T.getTime() + 60_000) }), { ok: false, reason: "replayed" });
  } finally {
    await pool.end();
  }
});

test("--reset-totp and --reset-password: new secret, replay step cleared, open sessions revoked, one operator_reset row", { skip }, async () => {
  const pool = await openPool("ap_ops");
  try {
    const email = `ops-${randomUUID().slice(0, 8)}@example.com`;
    const added = await addOperator(deps(pool, email), { email, resetPassword: false, resetTotp: false, readPassword: async () => PASSWORD });
    const s = store(pool);
    const a = newOpsSession();
    assert.ok((await s.openSession({ operatorId: added.operatorId, tokenHash: a.tokenHash, step: 7, now: T, expiresAt: new Date(T.getTime() + 60_000) })).ok);
    const r = await addOperator(deps(pool, email), { email, resetPassword: true, resetTotp: true, readPassword: async () => "a new operator passphrase" });
    assert.equal(r.kind, "reset");
    assert.equal(r.sessionsRevoked, 1);
    assert.notEqual(r.setup?.secret, added.setup?.secret);
    const op = await s.findOperator(email);
    assert.ok(op);
    assert.equal(op.totpLastStep, null);
    assert.equal(openSecret(KEY, op.totpSecretBox, email), r.setup?.secret);
    assert.ok(await verifyPassword("a new operator passphrase", op.passwordHash));
    assert.equal(await s.resolveSession(a.tokenHash), null);
    const audit = await auditOf(pool, added.operatorId);
    assert.deepEqual(audit.map((x) => x.action), ["operator_added", "operator_reset", "signed_in"]);
    assert.deepEqual(byAction(audit, "operator_reset")?.after, { password: "reset", totp: "reset", sessions_revoked: 1 });
  } finally {
    await pool.end();
  }
});
