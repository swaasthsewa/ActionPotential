import { test } from "node:test";
import assert from "node:assert/strict";
import { check as rls, fix, PLATFORM_TABLES } from "../../scripts/check-migration-rls.ts";
import { check as appendOnly } from "../../scripts/check-append-only.ts";

const good = `
CREATE TABLE people (id uuid primary key, workspace_id uuid not null, display_name text);
ALTER TABLE people ENABLE ROW LEVEL SECURITY;
ALTER TABLE people FORCE ROW LEVEL SECURITY;
CREATE POLICY people_isolation ON people USING (workspace_id = current_setting('app.workspace_id')::uuid);
`;

test("tenant table with RLS and policy passes", () => {
  assert.deepEqual(rls(good), []);
});

test("non-tenant tables are skipped", () => {
  assert.deepEqual(rls("CREATE TABLE users (id uuid primary key);"), []);
  assert.deepEqual(rls("CREATE TABLE lookup (id int); -- non-tenant"), []);
});

test("missing workspace_id, RLS and policy fail", () => {
  assert.deepEqual(rls("CREATE TABLE notes (id uuid primary key);").map((p) => p.missing), ["workspace_id", "enable_rls", "force_rls", "policy"]);
  assert.deepEqual(rls(good.replace(/ALTER TABLE people FORCE[^\n]*\n/, "")).map((p) => p.missing), ["force_rls"]);
  assert.deepEqual(rls(good.replace(/CREATE POLICY[^\n]*\n/, "")).map((p) => p.missing), ["policy"]);
});

// CR1-R55.1, CR1-R58.1, Addendum 16.9: the platform tables of 0029 are a named exception list; every other table stays strict.
test("platform tables are skipped by name only; a look-alike or a new table still needs RLS", () => {
  assert.deepEqual([...PLATFORM_TABLES].sort(), ["account_mail_outbox", "operators", "ops_audit", "ops_sessions", "password_reset_tokens", "plan_limits", "plans", "process_heartbeats", "service_charges", "unit_costs"]);
  for (const t of PLATFORM_TABLES) assert.deepEqual(rls(`CREATE TABLE ${t} (id uuid primary key, code text);`), [], t);
  for (const t of ["plans_archive", "my_plans", "workspace_plans", "usage_counters"]) {
    assert.deepEqual(rls(`CREATE TABLE ${t} (id uuid primary key);`).map((p) => p.missing), ["workspace_id", "enable_rls", "force_rls", "policy"], t);
  }
  assert.equal(PLATFORM_TABLES.has("workspaces"), false);
});

test("--fix appends the missing statements and the result passes", () => {
  const bad = "CREATE TABLE notes (id uuid primary key, workspace_id uuid not null);\n";
  const fixed = fix(bad);
  assert.deepEqual(rls(fixed), []);
  assert.equal(fix(fixed), fixed);
});

test("--fix cannot add a missing workspace_id", () => {
  assert.deepEqual(rls(fix("CREATE TABLE notes (id uuid);")).map((p) => p.missing), ["workspace_id"]);
});

const trig = (t: string, ev: string) =>
  `CREATE TRIGGER ${t}_ro BEFORE ${ev} ON ${t} FOR EACH ROW EXECUTE FUNCTION reject_change();\n`;

test("append-only tables need no-update and no-delete triggers", () => {
  const create = "CREATE TABLE audit_log (id uuid, workspace_id uuid);\n";
  assert.deepEqual(appendOnly(create).map((p) => p.missing), ["no_update_trigger", "no_delete_trigger"]);
  assert.deepEqual(appendOnly(create + trig("audit_log", "UPDATE")).map((p) => p.missing), ["no_delete_trigger"]);
  assert.deepEqual(appendOnly(create + trig("audit_log", "UPDATE OR DELETE")), []);
  assert.deepEqual(appendOnly(create + trig("audit_log", "UPDATE") + trig("audit_log", "DELETE")), []);
});

test("consent_* and ledger_checkpoints are covered, other tables are not", () => {
  assert.equal(appendOnly("CREATE TABLE consent_events (id int);").length, 2);
  assert.equal(appendOnly("ALTER TABLE ledger_checkpoints ADD COLUMN x int;").length, 2);
  // CR1-R31.1: the stage history is append-only too.
  assert.equal(appendOnly("CREATE TABLE opportunity_stage_history (id int);").length, 2);
  assert.deepEqual(appendOnly("CREATE TABLE opportunity_stage_history (id int);\n" + trig("opportunity_stage_history", "UPDATE OR DELETE")), []);
  assert.deepEqual(appendOnly("CREATE TABLE people (id int);"), []);
  assert.deepEqual(appendOnly("-- audit_log mentioned in a comment only\nSELECT 1;"), []);
});

test("a trigger on another table does not satisfy the rule", () => {
  const sql = "CREATE TABLE consent_receipts (id int);\n" + trig("consent_events", "UPDATE OR DELETE");
  assert.equal(appendOnly(sql).filter((p) => p.table === "consent_receipts").length, 2);
});

// CR1-R53.6, CR1-P9: ap_ops may hold grants on platform tables, the schema and the ops_ definer functions only.
const opsGrant = (sql: string): string[] => rls(sql).filter((p) => p.missing === "ops_grant").map((p) => p.table);

test("ap_ops grants on platform tables, the schema and ops_ functions pass", () => {
  assert.deepEqual(opsGrant("GRANT USAGE ON SCHEMA public TO ap_ops;"), []);
  assert.deepEqual(opsGrant("GRANT SELECT, INSERT, UPDATE ON plans, plan_limits, service_charges, unit_costs TO ap_ops;"), []);
  assert.deepEqual(opsGrant("GRANT SELECT, INSERT ON TABLE public.ops_audit TO ap_ops;"), []);
  assert.deepEqual(opsGrant("GRANT EXECUTE ON FUNCTION ops_usage(date), ops_ai_usage(date, date), uuid_v7() TO ap_ops;"), []);
  // Other roles and revokes are not this check's business.
  assert.deepEqual(opsGrant("GRANT SELECT ON people TO ap_app;\nREVOKE ALL ON people FROM ap_ops;"), []);
});

test("an ap_ops grant on a workspace table fails, in every spelling", () => {
  assert.deepEqual(opsGrant("GRANT SELECT ON people TO ap_ops;"), ["people"]);
  assert.deepEqual(opsGrant("GRANT SELECT ON plans, members TO ap_app, ap_ops;"), ["members"]);
  assert.deepEqual(opsGrant('GRANT SELECT (id, display_name) ON TABLE "public"."people" TO "ap_ops" WITH GRANT OPTION;'), ["people"]);
  assert.deepEqual(opsGrant("grant select on facts to ap_ops;"), ["facts"]);
  assert.deepEqual(opsGrant("GRANT SELECT ON workspaces TO ap_ops;"), ["workspaces"]);
  assert.deepEqual(opsGrant("GRANT SELECT\n  ON identities\n  TO ap_ops;"), ["identities"]);
});

test("broad ap_ops grants fail: ALL TABLES, sequences, other functions, default privileges and role membership", () => {
  assert.deepEqual(opsGrant("GRANT SELECT ON ALL TABLES IN SCHEMA public TO ap_ops;"), ["ALL TABLES IN SCHEMA public"]);
  assert.deepEqual(opsGrant("GRANT USAGE ON SEQUENCE facts_ord_seq TO ap_ops;"), ["SEQUENCE facts_ord_seq"]);
  assert.deepEqual(opsGrant("GRANT EXECUTE ON FUNCTION erase_person(uuid, uuid, text) TO ap_ops;"), ["function erase_person"]);
  assert.deepEqual(opsGrant("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ap_ops;"), ["default privileges"]);
  assert.deepEqual(opsGrant("GRANT ap_app TO ap_ops;"), ["role ap_app"]);
});

test("a GRANT inside a function body or a comment is not read as a statement", () => {
  const body = "CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN EXECUTE 'GRANT SELECT ON people TO ap_ops'; END $$;";
  assert.deepEqual(opsGrant(body), []);
  assert.deepEqual(opsGrant("-- GRANT SELECT ON people TO ap_ops;\nSELECT 1;"), []);
});

test("append-only: ops_audit needs its no-update and no-delete triggers (CR1-P12)", () => {
  assert.deepEqual(appendOnly("CREATE TABLE ops_audit (id uuid);").map((p) => p.missing), ["no_update_trigger", "no_delete_trigger"]);
  assert.deepEqual(appendOnly("CREATE TABLE ops_audit (id uuid);\n" + trig("ops_audit", "UPDATE OR DELETE")), []);
  assert.deepEqual(appendOnly("CREATE INDEX ops_audit_at_idx ON other_table (at);"), [], "a name that only starts with ops_audit");
});
