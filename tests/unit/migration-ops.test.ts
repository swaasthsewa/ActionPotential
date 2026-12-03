// Migrations 0034 and 0035 read as text (CR-01 tasks 55.1 and 58.1): CR1-R53.5, CR1-R53.6, CR1-R54.1, CR1-R54.2, CR1-P9,
// CR1-P12. The Postgres behaviour is in ops-platform-pg, ops-functions-pg and heartbeat-pg.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check as rls, opsGrants, PLATFORM_TABLES } from "../../scripts/check-migration-rls.ts";
import { check as appendOnly } from "../../scripts/check-append-only.ts";
import { DEMO_CLEANUP_QUEUE } from "../../src/modules/scheduler-jobs/index.ts";

const raw34 = readFileSync("db/migrations/0034_ops_platform.sql", "utf8");
const raw35 = readFileSync("db/migrations/0035_ops_functions.sql", "utf8");
const sql34 = raw34.replace(/--[^\n]*/g, "");
const sql35 = raw35.replace(/--[^\n]*/g, "");

const OPS_FUNCTIONS = [
  "ops_workspace_summary()",
  "ops_usage(date)",
  "ops_ai_usage(date, date)",
  "ops_storage_bytes()",
  "ops_job_stats()",
  "ops_demo_stats()",
  "ops_queue_demo_purge(uuid)",
];

test("0034 and 0035 pass the RLS, ap_ops-grant and append-only guards", () => {
  for (const raw of [raw34, raw35]) {
    assert.deepEqual(rls(raw), []);
    assert.deepEqual(opsGrants(raw), []);
    assert.deepEqual(appendOnly(raw), []);
  }
});

test("0034 creates four platform tables with no workspace_id, revoked from PUBLIC", () => {
  const created = [...sql34.matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(created, ["operators", "ops_sessions", "ops_audit", "process_heartbeats"]);
  for (const t of created) assert.ok(PLATFORM_TABLES.has(t as string), t);
  assert.doesNotMatch(sql34, /workspace_id|ROW LEVEL SECURITY|SECURITY DEFINER/);
  assert.match(sql34, /REVOKE ALL ON operators, ops_sessions, ops_audit, process_heartbeats FROM PUBLIC;/);
});

test("0034 columns: hashed session tokens, a sealed TOTP secret, the replay step, and the heartbeat key", () => {
  assert.match(sql34, /token_hash bytea NOT NULL UNIQUE CHECK \(octet_length\(token_hash\) = 32\)/);
  assert.doesNotMatch(sql34, /\btoken text\b/, "no raw session token column");
  assert.match(sql34, /totp_secret_box text NOT NULL/);
  assert.match(sql34, /totp_last_step bigint/);
  assert.match(sql34, /disabled boolean NOT NULL DEFAULT false/);
  assert.match(sql34, /expires_at <= created_at \+ interval '8 hours'/);
  assert.match(sql34, /process text NOT NULL CHECK \(process IN \('web', 'worker', 'scheduler'\)\)/);
  assert.match(sql34, /PRIMARY KEY \(process, instance\)/);
  for (const col of ["operator_id uuid NOT NULL REFERENCES operators (id)", "action text NOT NULL", "target_kind text NOT NULL", "target_id text", "before jsonb", "after jsonb", "at timestamptz NOT NULL DEFAULT now()"]) {
    assert.ok(sql34.includes(col), col);
  }
});

test("0034 grants: ap_ops reads and writes its tables without DELETE and only inserts ops_audit; ap_app upserts heartbeats only", () => {
  const grants = [...sql34.matchAll(/GRANT ([^;]*?) ON ([^;]*?) TO ([^;]*?);/g)].map((m) => `${m[1]} ON ${m[2]} TO ${m[3]}`);
  assert.deepEqual(grants, [
    "SELECT, INSERT, UPDATE ON operators, ops_sessions, process_heartbeats TO ap_ops",
    "SELECT, INSERT ON ops_audit TO ap_ops",
    "SELECT, INSERT, UPDATE ON process_heartbeats TO ap_app",
  ]);
  assert.match(sql34, /CREATE TRIGGER ops_audit_no_update_delete BEFORE UPDATE OR DELETE ON ops_audit\s+FOR EACH ROW EXECUTE FUNCTION reject_mutation\(\);/);
  assert.match(sql34, /CREATE TRIGGER ops_audit_no_truncate BEFORE TRUNCATE ON ops_audit\s+FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation\(\);/);
});

test("0035: each ops_ function is SECURITY DEFINER with a pinned search_path, owned by ap_ops_definer, revoked from PUBLIC and run by ap_ops only", () => {
  const defs = [...sql35.matchAll(/CREATE FUNCTION (ops_\w+)\(/g)].map((m) => m[1]);
  assert.deepEqual(defs, OPS_FUNCTIONS.map((f) => f.split("(")[0]));
  for (const name of defs) {
    const body = new RegExp(`CREATE FUNCTION ${name}\\([\\s\\S]*?\\n\\$\\$;`).exec(sql35)?.[0] ?? "";
    assert.match(body, /SECURITY DEFINER SET search_path = pg_catalog, public AS \$\$/, name);
  }
  for (const f of OPS_FUNCTIONS) assert.ok(sql35.includes(`ALTER FUNCTION ${f} OWNER TO ap_ops_definer;`), f);
  const revoke = /REVOKE ALL ON FUNCTION ([\s\S]*?) FROM PUBLIC;/.exec(sql35)?.[1]?.replace(/\s+/g, " ");
  const grant = /GRANT EXECUTE ON FUNCTION ([\s\S]*?) TO ([\w, ]+);/.exec(sql35);
  assert.equal(revoke, OPS_FUNCTIONS.join(", "));
  assert.equal(grant?.[1]?.replace(/\s+/g, " "), OPS_FUNCTIONS.join(", "));
  assert.equal(grant?.[2], "ap_ops");
  assert.equal((sql35.match(/GRANT EXECUTE/g) ?? []).length, 1);
  assert.match(sql35, /CREATE ROLE ap_ops_definer NOLOGIN BYPASSRLS;/);
  assert.match(sql35, /GRANT CREATE ON SCHEMA public TO ap_ops_definer;[\s\S]*REVOKE CREATE ON SCHEMA public FROM ap_ops_definer;/);
  assert.match(sql35, /GRANT INSERT ON jobs, ops_audit TO ap_ops_definer;/);
  assert.doesNotMatch(sql35, /GRANT[^;]*\b(UPDATE|DELETE|TRUNCATE|ALL)\b[^;]*TO ap_ops_definer/);
});

test("0035: the plan-writing functions are phase M and not here; the purge queues the existing job and writes one audit row", () => {
  for (const f of ["ops_assign_plan", "ops_add_charge", "ops_close_plan_request"]) assert.doesNotMatch(sql35, new RegExp(`\\b${f}\\b`));
  const purge = /CREATE FUNCTION ops_queue_demo_purge[\s\S]*?\n\$\$;/.exec(sql35)?.[0] ?? "";
  assert.equal((purge.match(/INSERT INTO public\.ops_audit/g) ?? []).length, 1);
  assert.equal((purge.match(/INSERT INTO public\.jobs/g) ?? []).length, 1);
  assert.ok(purge.includes(`'${DEMO_CLEANUP_QUEUE}'`), "the queue of the hourly purge job");
  assert.match(purge, /RAISE EXCEPTION 'not an active operator' USING ERRCODE = 'insufficient_privilege'/);
});

test("0035: job failures carry a code only; last_error is never returned", () => {
  assert.match(sql35, /ALTER TABLE jobs ADD COLUMN error_code text CHECK \(error_code IS NULL OR error_code ~ '\^\[A-Za-z0-9_\]\{1,64\}\$'\);/);
  assert.match(sql35, /ALTER TABLE jobs ADD COLUMN failed_at timestamptz;/);
  for (const body of sql35.match(/CREATE FUNCTION ops_\w+\([\s\S]*?\n\$\$;/g) ?? []) assert.doesNotMatch(body, /last_error/);
  assert.equal((sql35.match(/CREATE FUNCTION ops_\w+\([\s\S]*?\n\$\$;/g) ?? []).length, OPS_FUNCTIONS.length);
});
