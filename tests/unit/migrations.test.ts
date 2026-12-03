import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { check as rls } from "../../scripts/check-migration-rls.ts";
import { check as appendOnly } from "../../scripts/check-append-only.ts";

const dir = "db/migrations";
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const all = files.map((f) => readFileSync(`${dir}/${f}`, "utf8")).join("\n").replace(/--[^\n]*/g, "");

// CR-02 reserves 0037 to 0049 by zone (design "Migration slots"), and the zones' files land in merge order, so a slot may be
// empty for a while (0042 was released; 0045 and 0046 are Wave 3; 0047 came first for the morning brief, W2-D4). Below the
// CR-02 range there are no gaps; inside it each number appears once.
const CR2_SLOTS = { first: 37, last: 49 };

test("migrations are numbered from 0001 in order with no gaps below the CR-02 slots, up to at least 0021", () => {
  assert.ok(files.length >= 21);
  const nums = files.map((f) => Number(f.slice(0, 4)));
  assert.equal(new Set(nums).size, nums.length, "each number once");
  const below = nums.filter((n) => n < CR2_SLOTS.first);
  assert.deepEqual(below, Array.from({ length: below.length }, (_, i) => i + 1));
  assert.equal(below.length, CR2_SLOTS.first - 1);
  for (const n of nums.filter((x) => x >= CR2_SLOTS.first)) assert.ok(n <= CR2_SLOTS.last, `migration ${n} is outside the CR-02 slots`);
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
  // Plus purge_demo_workspace (0010, owned by ap_demo_purger).
  // Plus six auth_* functions (0011).
  // Plus a new auth_create_account, the auth_create_session replacement and purge_expired_sessions (0012).
  // Plus list_workspace_ids (0013, ids only).
  // Plus demo_create_user and the purge_demo_workspace replacement (0017).
  // Plus the purge_demo_workspace replacement that adds opportunity_stage_history (0022).
  // Plus erase_person (0025, owned by ap_eraser) and the purge_demo_workspace replacement that adds erasure_requests (0026).
  // Plus the resolve_public_token replacement that skips revoked rows and mcp_key_revoked (0027, a boolean only).
  // Plus, in 0028: the auth_resolve_session replacement that skips removed members, invite_create_account and accept_invite
  // (ap_web_login only), member_emails (the set workspace only) and the purge_demo_workspace replacement that adds invites.
  // 0031 replaces purge_demo_workspace again (ai_usage_calls added). 0032 (CR1-R46.1) replaces erase_person (it also redacts
  // the Guardian_Requests) and purge_demo_workspace (guardian_requests first): no new definer.
  // Plus, in 0035 (CR1-R53.6, CR1-P9), the seven operator functions owned by ap_ops_definer and run by ap_ops only:
  // ops_workspace_summary, ops_usage, ops_ai_usage, ops_storage_bytes, ops_job_stats, ops_demo_stats, ops_queue_demo_purge.
  // Plus, in 0036 (CR1-R55.4, CR1-R58.3, CR1-R59.2, CR1-R56.8): six new operator functions (ops_assign_plan, ops_add_charge,
  // ops_close_plan_request, ops_plan_requests, ops_workspace_charges, ops_usage_counters), ops_workspace_summary made again
  // with the plan columns, the ops_storage_bytes and purge_demo_workspace replacements with the new tables, and
  // assign_demo_plan (owned by ap_definer, run by ap_app for a demo copy only).
  // 0037 (CR-02 W1-D1, CR2-R11.1) replaces erase_person, ops_storage_bytes and purge_demo_workspace with the reminders table in
  // them: no new definer (reminders_guard runs as the caller).
  // Plus, in 0040 (CR-02 W2-J5 and W2-J6, CR2-R30.1): ops_set_live and ops_go_live_facts (owned by ap_ops_definer, run by ap_ops
  // only), and the ops_storage_bytes and purge_demo_workspace replacements with go_live_events and workspace_own_identifiers
  // (workspaces_live_guard runs as the caller).
  // Plus, in 0043 (CR-02 W2-A6, CR2-R18), seven password reset functions: auth_request_password_reset,
  // auth_password_reset_mailed, auth_password_reset_status, auth_use_password_reset, auth_issue_member_reset and
  // account_mail_outbox_add (owned by ap_definer, ap_web_login only), and ops_issue_owner_reset (ap_ops_definer, ap_ops only).
  // 0044 (CR-02 W2-E6, CR2-R22.1) replaces ops_storage_bytes and purge_demo_workspace with card_batches in them: no new
  // definer (card_batches_guard and captures_batch_guard run as the caller).
  // Plus, in 0041 (CR-02 W2-F3 and W2-F4, CR2-R23.2, CR2-R25.1): resolve_capture_handshake (owned by ap_definer, run by ap_app,
  // token hash in, workspace, capture and event out) and the erase_person replacement that also clears the guardian's
  // hand-over contact (capture_handshake_tokens_guard runs as the caller).
  // Plus, in 0045 (CR-02 W3-L6, W3-L8 and W3-L2; CR2-R40.1, CR2-R42.2, CR2-R36.2): rotate_signing_key (owned by ap_key_rotator,
  // run by ap_app, for a current owner only), the erase_person replacement on the 64-bit ledger lock and the claim_job
  // replacement that orders by priority (workspaces_locked_columns and jobs_clear_steps run as the caller).
  // Plus, in 0046 (CR-02 W3-L8, CR2-R42.1): the ops_storage_bytes and purge_demo_workspace replacements with retention_runs
  // (retention_due and retention_redact_source_text are SECURITY INVOKER and run as ap_app).
  assert.equal((all.match(/SECURITY DEFINER/g) ?? []).length, 73);
  assert.match(all, /CREATE OR REPLACE FUNCTION claim_job[\s\S]*?locked_until/);
  // The only UPDATE any role holds on an append-only table is the erasure exception of AC-R26.3: two columns, to ap_eraser.
  const erasureGrant = "GRANT SELECT, UPDATE (guardian, field_salts) ON consent_receipts TO ap_eraser;";
  assert.equal(all.split(erasureGrant).length - 1, 1);
  assert.doesNotMatch(all.replace(erasureGrant, ""), /GRANT[^;]*(UPDATE|DELETE)[^;]* ON (audit_log|consent_receipts|consent_events|ledger_checkpoints|ops_audit)\b/);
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

const purgeSql = readFileSync(`${dir}/0010_demo_copy_purge.sql`, "utf8").replace(/--[^\n]*/g, "");

/** Tables created in 0001..0009 with the tables each one REFERENCES (workspaces excluded) and whether it has a workspace_id column. */
function tenantTables(): Map<string, { refs: string[]; hasWorkspaceId: boolean }> {
  const out = new Map<string, { refs: string[]; hasWorkspaceId: boolean }>();
  for (const f of files.filter((x) => x < "0010")) {
    const sql = readFileSync(`${dir}/${f}`, "utf8").replace(/--[^\n]*/g, "");
    for (const m of sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\);/g)) {
      const refs = [...m[2].matchAll(/REFERENCES (\w+) \(/g)].map((r) => r[1]).filter((t) => t !== "workspaces");
      out.set(m[1], { refs, hasWorkspaceId: /\bworkspace_id uuid NOT NULL/.test(m[2]) });
    }
  }
  return out;
}

function purgeList(): string[] {
  const m = /v_tables text\[\] := ARRAY\[([\s\S]*?)\];/.exec(purgeSql);
  assert.ok(m, "purge table list");
  return [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]);
}

test("0010 purge list covers every table with a workspace_id column", () => {
  const expected = [...tenantTables()].filter(([, v]) => v.hasWorkspaceId).map(([t]) => t).sort();
  assert.ok(expected.length >= 20, "table discovery found the schema");
  assert.deepEqual([...purgeList()].sort(), expected);
  assert.equal(new Set(purgeList()).size, purgeList().length, "no duplicates");
  assert.ok(!purgeList().includes("workspaces"), "workspaces is deleted last by id");
  assert.ok(purgeSql.indexOf("DELETE FROM public.workspaces") > purgeSql.indexOf("FOREACH v_table"));
});

test("0010 purge list deletes a referencing table before the table it references", () => {
  const list = purgeList();
  const tables = tenantTables();
  for (const [t, v] of tables) {
    for (const ref of v.refs) {
      assert.ok(list.indexOf(t) < list.indexOf(ref), `${t} must come before ${ref}`);
    }
  }
});

test("0010 grants the purger only SELECT and DELETE on the purge list and workspaces", () => {
  const grants = [...purgeSql.matchAll(/GRANT ([^;]*?) ON\s+([^;]*?)\s+TO ap_demo_purger/g)];
  const onTables = grants.filter((g) => !/ON SCHEMA/.test(g[0]) && g[1] !== "CREATE");
  assert.equal(onTables.length, 1);
  assert.equal(onTables[0][1].replace(/\s+/g, " "), "SELECT, DELETE");
  const granted = onTables[0][2].split(",").map((x) => x.trim()).sort();
  assert.deepEqual(granted, [...purgeList(), "workspaces"].sort());
  assert.doesNotMatch(purgeSql, /GRANT[^;]*\b(INSERT|UPDATE|TRUNCATE|ALL)\b[^;]*TO ap_demo_purger/);
  assert.match(purgeSql, /CREATE ROLE ap_demo_purger NOLOGIN BYPASSRLS/);
});

test("0010 purge function is a definer owned by ap_demo_purger, callable only by ap_app", () => {
  assert.match(purgeSql, /CREATE FUNCTION purge_demo_workspace\(p_workspace_id uuid\) RETURNS jsonb/);
  assert.match(purgeSql, /SECURITY DEFINER SET search_path = pg_catalog, public/);
  assert.match(purgeSql, /ALTER FUNCTION purge_demo_workspace\(uuid\) OWNER TO ap_demo_purger/);
  assert.match(purgeSql, /REVOKE CREATE ON SCHEMA public FROM ap_demo_purger/);
  assert.match(purgeSql, /REVOKE ALL ON FUNCTION purge_demo_workspace\(uuid\) FROM PUBLIC/);
  assert.match(purgeSql, /GRANT EXECUTE ON FUNCTION purge_demo_workspace\(uuid\) TO ap_app/);
  assert.doesNotMatch(purgeSql, /GRANT EXECUTE ON FUNCTION purge_demo_workspace[^;]*TO (PUBLIC|ap_definer)/);
});

test("0010 purge refuses unless the demo has expired by the database clock", () => {
  const fn = /CREATE FUNCTION purge_demo_workspace[\s\S]*?\n\$\$;/.exec(purgeSql)?.[0] ?? "";
  assert.ok(fn, "function body");
  assert.doesNotMatch(fn.split("RETURNS")[0], /timestamp/i, "no timestamp parameter");
  assert.match(fn, /v_expires IS NULL OR v_expires > now\(\)/);
  assert.match(fn, /RAISE EXCEPTION[^;]*ERRCODE = 'insufficient_privilege'/);
  assert.match(fn, /pg_advisory_xact_lock\(hashtextextended\(p_workspace_id::text, 0\)\)/);
  assert.match(fn, /set_config\('ap\.demo_purge_workspace', p_workspace_id::text, true\)/);
  assert.match(fn, /RETURN NULL/);
  assert.match(fn, /RAISE LOG 'purged demo workspace %: %', p_workspace_id, v_counts/);
});

test("0010 trigger function allows only a flagged row DELETE by ap_demo_purger and still rejects TRUNCATE", () => {
  const fn = /CREATE OR REPLACE FUNCTION reject_mutation[\s\S]*?\n\$\$;/.exec(purgeSql)?.[0] ?? "";
  assert.ok(fn, "function body");
  assert.match(fn, /TG_OP = 'DELETE' AND TG_LEVEL = 'ROW'/);
  assert.match(fn, /current_user = 'ap_demo_purger'/);
  assert.match(fn, /OLD\.workspace_id::text = nullif\(current_setting\('ap\.demo_purge_workspace', true\), ''\)/);
  assert.match(fn, /RETURN OLD;[\s\S]*RAISE EXCEPTION '% is append-only/);
  // The TRUNCATE triggers from 0003 are not replaced, and TRUNCATE has no OLD row, so it reaches the RAISE.
  assert.doesNotMatch(purgeSql, /DROP TRIGGER[^;]*truncate/i);
  assert.doesNotMatch(purgeSql, /TRUNCATE\s+TO/i);
  // Never DROP TRIGGER (a window without the guard); CREATE OR REPLACE TRIGGER is atomic and keeps the H3 check satisfied.
  assert.doesNotMatch(purgeSql, /DROP TRIGGER/i);
  for (const t of ["cr_append_only_rows", "ce_append_only_rows", "ledger_checkpoints_no_update_delete", "audit_log_no_update_delete"]) {
    assert.match(purgeSql, new RegExp(`CREATE OR REPLACE TRIGGER ${t} BEFORE UPDATE OR DELETE ON \\w+\\s+FOR EACH ROW`));
  }
});

test("0010 makes workspaces.demo_expires_at immutable after insert", () => {
  const fn = /CREATE OR REPLACE FUNCTION workspaces_demo_expiry_immutable[\s\S]*?\n\$\$;/.exec(purgeSql)?.[0] ?? "";
  assert.match(fn, /NEW\.demo_expires_at IS DISTINCT FROM OLD\.demo_expires_at/);
  assert.match(fn, /RAISE EXCEPTION/);
  assert.match(purgeSql, /CREATE TRIGGER workspaces_demo_expiry_immutable BEFORE UPDATE ON workspaces\s+FOR EACH ROW/);
});

test("0013 list_workspace_ids returns ids only, is owned by the definer and is granted to the app role alone", () => {
  const sql = readFileSync(`${dir}/0013_list_workspace_ids.sql`, "utf8").replace(/--[^\n]*/g, "");
  assert.match(sql, /CREATE FUNCTION list_workspace_ids\(p_after uuid DEFAULT NULL, p_limit integer DEFAULT 500\)\s+RETURNS TABLE \(id uuid\)/);
  assert.match(sql, /SECURITY DEFINER SET search_path = pg_catalog, public/);
  assert.match(sql, /demo_expires_at IS NULL OR w\.demo_expires_at > now\(\)/);
  assert.match(sql, /ALTER FUNCTION list_workspace_ids\(uuid, integer\) OWNER TO ap_definer/);
  assert.match(sql, /REVOKE ALL ON FUNCTION list_workspace_ids\(uuid, integer\) FROM PUBLIC/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION list_workspace_ids\(uuid, integer\) TO ap_app;/);
  assert.doesNotMatch(sql, /TO ap_web_login/);
});

// ---- 0017: captures and Demo_Persona users ----

const sql17 = readFileSync(`${dir}/0017_captures_demo_users.sql`, "utf8").replace(/--[^\n]*/g, "");
const purge17 = /v_tables text\[\] := ARRAY\[([\s\S]*?)\];/.exec(sql17)?.[1] ?? "";
const list17 = [...purge17.matchAll(/'(\w+)'/g)].map((x) => x[1]);

test("0017 purge list is the 0010 list plus captures, before the tables captures references", () => {
  assert.deepEqual([...list17].sort(), [...purgeList(), "captures"].sort());
  for (const ref of ["events", "members", "people"]) assert.ok(list17.indexOf("captures") < list17.indexOf(ref), `captures before ${ref}`);
  assert.ok(sql17.indexOf("DELETE FROM public.users") < sql17.indexOf("DELETE FROM public.workspaces WHERE id"), "users go before their workspace");
  assert.ok(sql17.indexOf("DELETE FROM public.sessions") < sql17.indexOf("DELETE FROM public.users"), "sessions go before their users");
  assert.match(sql17, /GRANT SELECT, DELETE ON captures, users, sessions TO ap_demo_purger/);
  assert.doesNotMatch(sql17, /GRANT[^;]*\b(INSERT|UPDATE|TRUNCATE|ALL)\b[^;]*TO ap_demo_purger/);
});

test("0017 demo_create_user makes only @demo.test users for a live demo copy, with no usable password", () => {
  const fn = /CREATE FUNCTION demo_create_user[\s\S]*?\n\$\$;/.exec(sql17)?.[0] ?? "";
  assert.match(fn, /SECURITY DEFINER SET search_path = pg_catalog, public/);
  assert.match(fn, /@demo\\.test\$/);
  assert.match(fn, /demo_expires_at IS NOT NULL AND w\.demo_expires_at > now\(\)/);
  assert.match(fn, /VALUES \(p_user_id, p_email, '!', p_workspace_id\)/);
  assert.match(sql17, /REVOKE ALL ON FUNCTION demo_create_user\(uuid, text, uuid\) FROM PUBLIC/);
  assert.match(sql17, /GRANT EXECUTE ON FUNCTION demo_create_user\(uuid, text, uuid\) TO ap_web_login;/);
  assert.doesNotMatch(sql17, /GRANT EXECUTE ON FUNCTION demo_create_user[^;]*ap_app/);
});

test("0017 captures dedupe on the client id and keep no more than a 10 MB image", () => {
  assert.match(sql17, /UNIQUE \(workspace_id, client_capture_id\)/);
  assert.match(sql17, /octet_length\(image\) <= 10485760/);
  assert.match(sql17, /ALTER TABLE captures FORCE ROW LEVEL SECURITY/);
  assert.match(sql17, /GRANT SELECT, INSERT, UPDATE ON captures TO ap_app/);
});
