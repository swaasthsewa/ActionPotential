import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { check as rls } from "../../scripts/check-migration-rls.ts";
import { check as appendOnly } from "../../scripts/check-append-only.ts";

const dir = "db/migrations";
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const all = files.map((f) => readFileSync(`${dir}/${f}`, "utf8")).join("\n").replace(/--[^\n]*/g, "");

test("migrations are numbered 0001 to 0009 in order", () => {
  assert.deepEqual(files.map((f) => f.slice(0, 4)), ["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008", "0009"]);
});

test("every tenant table has workspace_id, forced RLS and a policy; append-only triggers exist", () => {
  for (const f of files) {
    const sql = readFileSync(`${dir}/${f}`, "utf8");
    assert.deepEqual(rls(sql), [], f);
    assert.deepEqual(appendOnly(sql), [], f);
  }
});

test("the app role has no BYPASSRLS and the definer functions are narrow", () => {
  assert.match(all, /CREATE ROLE ap_app NOLOGIN NOBYPASSRLS/);
  assert.match(all, /CREATE FUNCTION resolve_public_token[\s\S]*?RETURNS TABLE \(workspace_id uuid, target_id uuid\)/);
  assert.match(all, /CREATE FUNCTION claim_job/);
  // resolve_public_token, claim_job (0002) and the claim_job replacement with a lease (0004).
  // Plus the claim_job(integer) with an attempt ceiling (0005).
  // Plus claim_job(integer, integer) and renew_job_lease (0006).
  // Plus expired_demo_workspaces (0007, ids only).
  assert.equal((all.match(/SECURITY DEFINER/g) ?? []).length, 7);
  assert.match(all, /CREATE OR REPLACE FUNCTION claim_job[\s\S]*?locked_until/);
  assert.doesNotMatch(all, /GRANT[^;]*(UPDATE|DELETE)[^;]* ON (audit_log|consent_receipts|consent_events|ledger_checkpoints)\b/);
});

test("the design's columns and uniques are present", () => {
  assert.match(all, /stall_window_days integer NOT NULL DEFAULT 45/);
  assert.match(all, /clock_offset_days integer NOT NULL DEFAULT 0/);
  assert.match(all, /timezone text NOT NULL DEFAULT 'Asia\/Kolkata'/);
  assert.match(all, /UNIQUE \(workspace_id, source, file_hash\)/);
  assert.match(all, /UNIQUE \(workspace_id, kind, value_normalised\)/);
  assert.match(all, /UNIQUE \(workspace_id, seq\)/);
  assert.match(all, /client_capture_id text/);
  assert.match(all, /field_hashes jsonb NOT NULL/);
  assert.match(all, /field_salts jsonb/);
});

test("0005 claim_job enforces the attempt ceiling and restores owner and grants", () => {
  const sql = readFileSync(`${dir}/0005_claim_job_attempt_ceiling.sql`, "utf8").replace(/--[^\n]*/g, "");
  assert.match(sql, /DROP FUNCTION claim_job\(\)/);
  assert.match(sql, /CREATE FUNCTION claim_job\(p_max_attempts integer DEFAULT 5\)/);
  assert.match(sql, /SET status = 'failed'[\s\S]*attempts >= p_max_attempts/);
  assert.match(sql, /c\.status = 'running'[\s\S]*c\.attempts < p_max_attempts/);
  assert.match(sql, /ALTER FUNCTION claim_job\(integer\) OWNER TO ap_definer/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION claim_job\(integer\) TO ap_app/);
});

test("0006 adds the lease token, a renewal function, and restores owner and grants", () => {
  const sql = readFileSync(`${dir}/0006_job_lease_token.sql`, "utf8").replace(/--[^\n]*/g, "");
  assert.match(sql, /ALTER TABLE jobs ADD COLUMN lease_token uuid/);
  assert.match(sql, /DROP FUNCTION claim_job\(integer\)/);
  assert.match(sql, /CREATE FUNCTION claim_job\(p_max_attempts integer DEFAULT 5, p_lease_seconds integer DEFAULT 300\)/);
  assert.match(sql, /lease_token = gen_random_uuid\(\)/);
  assert.match(sql, /CREATE FUNCTION renew_job_lease\(p_job_id uuid, p_lease_token uuid, p_seconds integer\)\s+RETURNS boolean/);
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /ALTER FUNCTION claim_job\(integer, integer\) OWNER TO ap_definer/);
  assert.match(sql, /ALTER FUNCTION renew_job_lease\(uuid, uuid, integer\) OWNER TO ap_definer/);
  assert.match(sql, /REVOKE ALL ON FUNCTION renew_job_lease\(uuid, uuid, integer\) FROM PUBLIC/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION renew_job_lease\(uuid, uuid, integer\) TO ap_app/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION claim_job\(integer, integer\) TO ap_app/);
});

test("0008 adds the pipeline columns to facts and a review_items table with forced RLS", () => {
  const sql = readFileSync(`${dir}/0008_pipeline_facts_review_items.sql`, "utf8").replace(/--[^\n]*/g, "");
  for (const col of ["import_ref text", "source_ref text", "quote text", "confidence_label text CHECK"]) assert.ok(sql.includes(`ALTER TABLE facts ADD COLUMN ${col}`), col);
  assert.match(sql, /CREATE TABLE review_items[\s\S]*workspace_id uuid NOT NULL REFERENCES workspaces \(id\)[\s\S]*fact_id uuid REFERENCES facts \(id\)/);
  assert.match(sql, /ALTER TABLE review_items FORCE ROW LEVEL SECURITY/);
  assert.deepEqual(rls(sql), []);
});

test("0009 gives facts and review_items an insertion ordinal that the pg stores order by", () => {
  const sql = readFileSync(`${dir}/0009_pipeline_read_order.sql`, "utf8").replace(/--[^\n]*/g, "");
  for (const t of ["facts", "review_items"]) assert.ok(sql.includes(`ALTER TABLE ${t} ADD COLUMN ord bigint GENERATED ALWAYS AS IDENTITY`), t);
  const store = readFileSync("src/modules/extract/pipeline/pg-store.ts", "utf8");
  assert.ok(!/ORDER BY created_at/.test(store));
  assert.equal((store.match(/ORDER BY ord/g) ?? []).length, 2);
});
