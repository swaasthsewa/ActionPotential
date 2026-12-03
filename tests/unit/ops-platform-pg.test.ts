// Migration 0034 against Postgres (CR-01 task 55.1; CR1-R53.1 to CR1-R53.3, CR1-R53.5, CR1-R53.6, CR1-P12): the operator
// platform tables, their checks, ap_ops's grants (refused on people), and ops_audit append-only for every role.
// Skips unless AP_TEST_DATABASE_URL is set. Each test runs in one transaction that is rolled back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { openPool, skip } from "./pg-helpers.ts";
import { addOperator, BOX, HASH, rolledBack } from "./ops-pg-fixtures.ts";

test("ap_ops is refused on people and every workspace table, and has no DELETE on its own tables (CR1-R53.6)", { skip }, async () => {
  const pool = await openPool();
  try {
    const role = (await pool.query("SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'ap_ops'")).rows[0];
    assert.deepEqual(role, { rolcanlogin: false, rolbypassrls: false, rolsuper: false });
    await rolledBack(pool, async (q, fails) => {
      await q("SET LOCAL ROLE ap_ops");
      await fails("SELECT * FROM people", [], "42501");
      await fails("SELECT count(*) FROM members", [], "42501");
      await fails("SELECT email FROM users", [], "42501");
      for (const t of ["operators", "ops_sessions", "ops_audit", "process_heartbeats"]) await fails(`DELETE FROM ${t}`, [], "42501");
    });
    const deletable = (
      await pool.query(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v') " +
          "AND (has_table_privilege('ap_ops', c.oid, 'DELETE') OR has_table_privilege('ap_ops', c.oid, 'TRUNCATE'))",
      )
    ).rows;
    assert.deepEqual(deletable, []);
    // The new tables are granted to the two roles that need them, and to PUBLIC not at all.
    const grants = (
      await pool.query(
        "SELECT table_name, grantee, string_agg(privilege_type, ',' ORDER BY privilege_type) AS privs FROM information_schema.role_table_grants " +
          "WHERE table_name IN ('operators', 'ops_sessions', 'ops_audit', 'process_heartbeats') AND grantee NOT IN ('ap_migrator') GROUP BY 1, 2 ORDER BY 1, 2",
      )
    ).rows;
    assert.deepEqual(grants, [
      { table_name: "operators", grantee: "ap_ops", privs: "INSERT,SELECT,UPDATE" },
      { table_name: "ops_audit", grantee: "ap_ops", privs: "INSERT,SELECT" },
      { table_name: "ops_audit", grantee: "ap_ops_definer", privs: "INSERT" },
      { table_name: "operators", grantee: "ap_ops_definer", privs: "SELECT" },
      { table_name: "ops_sessions", grantee: "ap_ops", privs: "INSERT,SELECT,UPDATE" },
      { table_name: "process_heartbeats", grantee: "ap_app", privs: "INSERT,SELECT,UPDATE" },
      { table_name: "process_heartbeats", grantee: "ap_ops", privs: "INSERT,SELECT,UPDATE" },
    ].sort((a, b) => a.table_name.localeCompare(b.table_name) || a.grantee.localeCompare(b.grantee)));
  } finally {
    await pool.end();
  }
});

test("operators: a lower-case unique email, a scrypt hash and a sealed TOTP secret only; the replay step moves forward", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q, fails) => {
      const id = await addOperator(q);
      await q("SET LOCAL ROLE ap_ops");
      const ins = "INSERT INTO operators (email, password_hash, totp_secret_box) VALUES ($1, $2, $3)";
      const email = (await q("SELECT email FROM operators WHERE id = $1::uuid", [id])).rows[0]?.email;
      await fails(ins, [email, HASH, BOX], "23505");
      await fails(ins, ["Ops@Example.com", HASH, BOX], "23514");
      await fails(ins, ["not-an-email", HASH, BOX], "23514");
      await fails(ins, ["ops2@example.com", "plain-password", BOX], "23514");
      await fails(ins, ["ops2@example.com", HASH, "JBSWY3DPEHPK3PXP"], "23514");
      await q("UPDATE operators SET totp_last_step = 59543234 WHERE id = $1::uuid", [id]);
      await fails("UPDATE operators SET totp_last_step = -1 WHERE id = $1::uuid", [id], "23514");
      await q("UPDATE operators SET disabled = true WHERE id = $1::uuid", [id]);
      const row = (await q("SELECT disabled, totp_last_step FROM operators WHERE id = $1::uuid", [id])).rows[0];
      assert.deepEqual(row, { disabled: true, totp_last_step: "59543234" });
    });
  } finally {
    await pool.end();
  }
});

test("ops_sessions: a 32-byte token hash, an existing operator and the 8-hour hard limit (CR1-R53.2)", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q, fails) => {
      const op = await addOperator(q);
      await q("SET LOCAL ROLE ap_ops");
      const ins = "INSERT INTO ops_sessions (token_hash, operator_id, created_at, last_seen_at, expires_at) VALUES ($1, $2::uuid, $3::timestamptz, $3::timestamptz, $4::timestamptz) RETURNING id";
      const t0 = "2026-12-01T09:00:00Z";
      const id = (await q(ins, [randomBytes(32), op, t0, "2026-12-01T17:00:00Z"])).rows[0]?.id;
      await q("UPDATE ops_sessions SET last_seen_at = '2026-12-01T09:20:00Z', revoked_at = '2026-12-01T09:25:00Z' WHERE id = $1::uuid", [id]);
      await fails(ins, [randomBytes(32), op, t0, "2026-12-01T17:00:01Z"], "23514");
      await fails(ins, [randomBytes(32), op, t0, t0], "23514");
      await fails(ins, [randomBytes(16), op, t0, "2026-12-01T09:30:00Z"], "23514");
      await fails(ins, [randomBytes(32), randomUUID(), t0, "2026-12-01T09:30:00Z"], "23503");
      await fails("UPDATE ops_sessions SET last_seen_at = '2026-12-01T08:00:00Z' WHERE id = $1::uuid", [id], "23514");
    });
  } finally {
    await pool.end();
  }
});

test("ops_audit is append-only: ap_ops may insert and read, and no role may update, delete or truncate a row (CR1-P12)", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q, fails) => {
      const op = await addOperator(q);
      await q("SET LOCAL ROLE ap_ops");
      const id = (
        await q(
          "INSERT INTO ops_audit (operator_id, action, target_kind, target_id, before, after) VALUES ($1::uuid, 'plan_assigned', 'workspace', $2, '{\"plan\":\"starter\"}', '{\"plan\":\"growth\"}') RETURNING id",
          [op, randomUUID()],
        )
      ).rows[0]?.id;
      assert.equal((await q("SELECT count(*)::int AS n FROM ops_audit WHERE id = $1::uuid", [id])).rows[0]?.n, 1);
      // ap_ops holds no UPDATE or DELETE grant at all.
      await fails("UPDATE ops_audit SET action = 'edited' WHERE id = $1::uuid", [id], "42501");
      await fails("DELETE FROM ops_audit WHERE id = $1::uuid", [id], "42501");
      await fails("INSERT INTO ops_audit (operator_id, action, target_kind) VALUES ($1::uuid, 'Bad Action', 'workspace')", [op], "23514");
      await q("RESET ROLE");
      // Even the table owner's side (here a superuser) is stopped by the trigger.
      await fails("UPDATE ops_audit SET action = 'edited' WHERE id = $1::uuid", [id], "23000");
      await fails("DELETE FROM ops_audit WHERE id = $1::uuid", [id], "23000");
      await fails("TRUNCATE ops_audit", [], "23000");
      await q("SET LOCAL ROLE ap_migrator");
      await fails("UPDATE ops_audit SET after = NULL WHERE id = $1::uuid", [id], "23000");
    });
  } finally {
    await pool.end();
  }
});
