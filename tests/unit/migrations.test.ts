import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { check as rls } from "../../scripts/check-migration-rls.ts";
import { check as appendOnly } from "../../scripts/check-append-only.ts";

const dir = "db/migrations";
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const all = files.map((f) => readFileSync(`${dir}/${f}`, "utf8")).join("\n").replace(/--[^\n]*/g, "");

test("migrations are numbered 0001 to 0005 in order", () => {
  assert.deepEqual(files.map((f) => f.slice(0, 4)), ["0001", "0002", "0003", "0004", "0005"]);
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
  assert.equal((all.match(/SECURITY DEFINER/g) ?? []).length, 4);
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
