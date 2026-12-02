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
  assert.deepEqual([...PLATFORM_TABLES].sort(), ["plan_limits", "plans", "service_charges", "unit_costs"]);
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
