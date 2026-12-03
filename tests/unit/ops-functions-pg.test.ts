// Migration 0035 against Postgres (CR-01 task 58.1; CR1-R53.5, CR1-R53.6, CR1-R54.2 to CR1-R54.4, CR1-R54.6, CR1-P9, CR1-P12),
// with the phase M functions of migration 0036 in the allow-list (their writes are tested in tests/unit/ops-plans-pg.test.ts)
// and the Go live functions of migration 0040 (CR2-R30.1; their writes are tested in tests/unit/go-live-pg.test.ts).
// CR1-P9: every ops_ function's result columns equal a fixed allow-list, no ops_ result carries a person's data, and ap_ops
// is refused on the person and member tables. CR1-P12: ops_queue_demo_purge writes exactly one ops_audit row and ops_audit
// refuses UPDATE and DELETE. The reads go through src/ops/pg-store.ts as ap_ops. Skips unless AP_TEST_DATABASE_URL is set.
// Each test runs in one transaction that is rolled back, so no fixture, job or audit row is left behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { openPool, skip } from "./pg-helpers.ts";
import { addOperator, rolledBack, type Q } from "./ops-pg-fixtures.ts";
import { createOpsPgStore, OPS_USAGE_KEYS } from "../../src/ops/pg-store.ts";
import { DEMO_CLEANUP_QUEUE } from "../../src/modules/scheduler-jobs/index.ts";

/** CR1-P9: the only ops_ functions, with their arguments and their result columns. A new function must be added here. */
const ALLOW_LIST: Record<string, { args: string; result: string }> = {
  ops_workspace_summary: {
    args: "",
    result:
      "TABLE(id uuid, name text, plan_code text, plan_version integer, price_monthly_inr integer, member_count bigint, created_at timestamp with time zone, sandbox boolean, demo boolean)",
  },
  ops_usage: { args: "p_month date", result: "TABLE(workspace_id uuid, key text, value bigint)" },
  ops_ai_usage: {
    args: "p_from date, p_to date",
    result: "TABLE(workspace_id uuid, day date, purpose text, model text, input_tokens bigint, output_tokens bigint, calls bigint)",
  },
  ops_storage_bytes: { args: "", result: "TABLE(workspace_id uuid, bytes bigint)" },
  ops_job_stats: { args: "", result: "TABLE(kind text, state text, count bigint, oldest_age interval, failures_24h jsonb)" },
  ops_demo_stats: { args: "", result: "TABLE(count bigint, oldest_age interval, bytes bigint)" },
  ops_queue_demo_purge: { args: "p_operator_id uuid", result: "uuid" },
  // 0036 (phase M).
  ops_assign_plan: { args: "p_workspace_id uuid, p_plan text, p_operator_id uuid", result: "uuid" },
  ops_add_charge: { args: "p_workspace_id uuid, p_charge_code text, p_quantity integer, p_note text, p_operator_id uuid", result: "uuid" },
  ops_close_plan_request: { args: "p_request_id uuid, p_status text, p_note text, p_operator_id uuid", result: "uuid" },
  ops_plan_requests: {
    args: "p_status text",
    result:
      "TABLE(id uuid, workspace_id uuid, workspace_name text, requested_plan_code text, message text, status text, operator_note text, created_at timestamp with time zone, closed_at timestamp with time zone)",
  },
  ops_workspace_charges: {
    args: "p_month date",
    result: "TABLE(id uuid, workspace_id uuid, code text, name text, kind text, quantity integer, unit_price_inr integer, total_inr bigint, added_at timestamp with time zone)",
  },
  ops_usage_counters: { args: "p_month date", result: "TABLE(workspace_id uuid, key text, value bigint, overage bigint)" },
  // 0040 (CR-02 W2-J5, CR2-R30.1): Go live. ops_go_live_facts says whether a grievance contact is set, never the contact.
  ops_set_live: { args: "p_workspace_id uuid, p_live boolean, p_reason text, p_operator_id uuid", result: "uuid" },
  ops_go_live_facts: {
    args: "",
    result: "TABLE(workspace_id uuid, sandbox boolean, demo boolean, live_since timestamp with time zone, grievance_contact_set boolean, plan_code text)",
  },
  // 0043 (CR-02 W2-A6, CR2-R18.2): an Operator's reset link for a workspace owner. It returns the link id and its expiry only.
  ops_issue_owner_reset: { args: "p_workspace_id uuid, p_email text, p_token_hash bytea, p_operator_id uuid", result: "TABLE(reset_id uuid, expires_at timestamp with time zone)" },
};

/** The ops_ functions that write (each with exactly one ops_audit row); every other one only reads. */
const WRITE_FUNCTIONS = ["ops_queue_demo_purge", "ops_assign_plan", "ops_add_charge", "ops_close_plan_request", "ops_set_live", "ops_issue_owner_reset"];

/** The tables that hold people, what they said and wrote, their receipts, and the members' emails (CR1-P9). */
const PERSON_TABLES = [
  "people", "identities", "facts", "source_items", "interactions", "drafts", "consent_receipts", "consent_events", "guardian_requests",
  "captures", "merges", "review_items", "erasure_requests", "audit_log", "members", "users", "sessions", "invites",
];

interface Fixture {
  ws: string;
  demoWs: string;
  kind: string;
  /** Text that may appear only in workspace rows: a person's name and email, a capture note, a member email, an error text. */
  secrets: string[];
}

/** One workspace with a person, an identity, a member (and a removed one), an Event, captures, an import, AI usage, an MCP_Key and
 *  failed jobs; and a live Demo_Copy. Written as ap_app in the open transaction. */
async function fixture(q: Q): Promise<Fixture> {
  const ws = randomUUID();
  const demoWs = randomUUID();
  const tag = randomUUID().replace(/-/g, "").slice(0, 10);
  const name = `Zephyrine Okonkwo-${tag}`;
  const email = `zephyrine.${tag}@example.com`;
  const memberEmail = `owner.${tag}@example.com`;
  const errorText = `could not send to ${email} at +91 99999 01234`;
  const kind = `pgt_ops_${tag}`;
  const owner = randomUUID();
  // A live workspace is made only by Go live (migration 0045), so the fixture inserts it as the superuser it connects as.
  await q("INSERT INTO workspaces (id, name, signing_key_id, sandbox) VALUES ($1::uuid, 'Ops fixture traders', 'k1', false)", [ws]);
  await q("SET LOCAL ROLE ap_app");
  await q("SELECT set_config('app.workspace_id', $1, true)", [ws]);
  await q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'owner')", [ws, owner]);
  await q("INSERT INTO members (workspace_id, user_id, role, removed_at) VALUES ($1::uuid, $2::uuid, 'staff', now())", [ws, randomUUID()]);
  const event = (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Ops expo', 'expo') RETURNING id", [ws])).rows[0]?.id;
  const person = (await q("INSERT INTO people (workspace_id, display_name) VALUES ($1::uuid, $2) RETURNING id", [ws, name])).rows[0]?.id;
  await q("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [ws, person, email]);
  const cap = "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_at, tag, agreement, note) VALUES ($1::uuid, $2::uuid, $3, now(), 'hot', 'card_given', $4)";
  await q(cap, [ws, event, `cap-now-${tag}`, name]);
  // A capture of an earlier month, which this month's count leaves out.
  await q(cap, [ws, event, `cap-old-${tag}`, name]);
  await q("UPDATE captures SET created_at = now() - interval '40 days' WHERE workspace_id = $1::uuid AND client_capture_id = $2", [ws, `cap-old-${tag}`]);
  await q("INSERT INTO imports (workspace_id, source, file_hash) VALUES ($1::uuid, 'whatsapp', $2)", [ws, `hash-${tag}`]);
  await q("INSERT INTO ai_usage (workspace_id, day, tokens) VALUES ($1::uuid, (now() AT TIME ZONE 'utc')::date, 1234)", [ws]);
  await q(
    "INSERT INTO ai_usage_calls (workspace_id, day, purpose, model, input_tokens, output_tokens, calls) VALUES ($1::uuid, (now() AT TIME ZONE 'utc')::date, 'import_extract', 'simulator', 1000, 234, 3)",
    [ws],
  );
  await q("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'mcp_key', $1::uuid)", [ws, randomBytes(32)]);
  const job = "INSERT INTO jobs (workspace_id, queue, idempotency_key, created_at) VALUES ($1::uuid, $2, $3, now() - interval '2 hours') RETURNING id";
  const failedCode = (await q(job, [ws, kind, "a"])).rows[0]?.id;
  const failedLease = (await q(job, [ws, kind, "b"])).rows[0]?.id;
  await q(job, [ws, kind, "c"]);
  await q("UPDATE jobs SET status = 'failed', last_error = $2, error_code = 'pg_42501' WHERE id = $1::uuid", [failedCode, errorText]);
  await q("UPDATE jobs SET status = 'failed', last_error = 'worker lease expired after 5 attempts' WHERE id = $1::uuid", [failedLease]);
  await q("SELECT set_config('app.workspace_id', $1, true)", [demoWs]);
  await q("INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at) VALUES ($1::uuid, 'Ops demo copy', 'k1', now() + interval '1 day')", [demoWs]);
  await q("RESET ROLE");
  await q("SELECT set_config('app.workspace_id', '', true)");
  await q("INSERT INTO users (id, email, password_hash, home_workspace_id) VALUES ($1::uuid, $2, '!', $3::uuid)", [owner, memberEmail, ws]);
  // Only the fixture's own text: a bare digit run such as a phone prefix would also match byte counts on a busy test database.
  return { ws, demoWs, kind, secrets: [name, email, memberEmail, errorText] };
}

test("CR1-P9: the ops_ functions are exactly the allow-listed ones, with the allow-listed result columns, definer-owned and ap_ops-only", { skip }, async () => {
  const pool = await openPool();
  try {
    const fns = (
      await pool.query(
        "SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) AS args, pg_get_function_result(p.oid) AS result, p.prosecdef, p.proconfig, " +
          "pg_get_userbyid(p.proowner) AS owner FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'ops\\_%' ORDER BY p.proname",
      )
    ).rows;
    assert.deepEqual(fns.map((f) => f.proname).sort(), Object.keys(ALLOW_LIST).sort(), "no ops_ function outside the allow-list");
    for (const f of fns) {
      const name = String(f.proname);
      assert.deepEqual({ args: f.args, result: f.result }, ALLOW_LIST[name], name);
      assert.equal(f.prosecdef, true, `${name} is SECURITY DEFINER`);
      assert.deepEqual(f.proconfig, ["search_path=pg_catalog, public"], `${name} pins search_path`);
      assert.equal(f.owner, "ap_ops_definer", name);
      const grantees = (await pool.query("SELECT DISTINCT pg_get_userbyid(a.grantee) AS g FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = $1 AND a.privilege_type = 'EXECUTE' ORDER BY 1", [f.oid])).rows.map((r) => r.g);
      assert.deepEqual(grantees, ["ap_ops", "ap_ops_definer"], `${name}: EXECUTE for ap_ops (and its owner) only, not PUBLIC`);
      for (const role of ["ap_app", "ap_web_login", "ap_definer", "ap_demo_purger", "ap_eraser"]) {
        const can = (await pool.query("SELECT has_function_privilege($1, $2::oid, 'EXECUTE') AS can", [role, f.oid])).rows[0]?.can;
        assert.equal(can, false, `${role} may not run ${name}`);
      }
    }
    const owner = (await pool.query("SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'ap_ops_definer'")).rows[0];
    assert.deepEqual(owner, { rolcanlogin: false, rolbypassrls: true, rolsuper: false });
  } finally {
    await pool.end();
  }
});

test("CR1-P9: ap_ops is refused on every person and member table, and the definer functions refuse a non-operator caller", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q, fails) => {
      await q("SET LOCAL ROLE ap_ops");
      for (const t of PERSON_TABLES) await fails(`SELECT * FROM ${t} LIMIT 1`, [], "42501");
      await fails("SELECT * FROM jobs LIMIT 1", [], "42501");
      await q("RESET ROLE");
      for (const role of ["ap_app", "ap_web_login"]) {
        await q(`SET LOCAL ROLE ${role}`);
        await fails("SELECT * FROM ops_workspace_summary()", [], "42501");
        await fails("SELECT ops_queue_demo_purge($1::uuid)", [randomUUID()], "42501");
        await fails("SELECT ops_assign_plan($1::uuid, 'demo', $1::uuid)", [randomUUID()], "42501");
        await fails("SELECT ops_add_charge($1::uuid, 'booth_kit', 1, NULL, $1::uuid)", [randomUUID()], "42501");
        await fails("SELECT ops_close_plan_request($1::uuid, 'done', NULL, $1::uuid)", [randomUUID()], "42501");
        await fails("SELECT * FROM ops_plan_requests(NULL)", [], "42501");
        await fails("SELECT * FROM ops_workspace_charges(current_date)", [], "42501");
        await fails("SELECT * FROM ops_usage_counters(current_date)", [], "42501");
        await fails("SELECT ops_set_live($1::uuid, true, 'reason', $1::uuid)", [randomUUID()], "42501");
        await fails("SELECT * FROM ops_go_live_facts()", [], "42501");
        await q("RESET ROLE");
      }
    });
    const granted = (
      await pool.query(
        "SELECT t FROM unnest($1::text[]) AS t WHERE has_table_privilege('ap_ops', t, 'SELECT') OR has_table_privilege('ap_ops', t, 'INSERT') " +
          "OR has_table_privilege('ap_ops', t, 'UPDATE') OR has_table_privilege('ap_ops', t, 'DELETE')",
        [PERSON_TABLES],
      )
    ).rows;
    assert.deepEqual(granted, []);
  } finally {
    await pool.end();
  }
});

test("CR1-P9: run as ap_ops, every read function returns workspace-level figures and no person's data", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q) => {
      // One snapshot for the whole test, so workspaces made or purged by test files running alongside do not shift the counts.
      await q("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      const f = await fixture(q);
      const month = String((await q("SELECT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM') AS m")).rows[0]?.m);
      const today = String((await q("SELECT ((now() AT TIME ZONE 'utc')::date)::text AS d")).rows[0]?.d);
      await q("SET LOCAL ROLE ap_ops");
      const store = createOpsPgStore({ query: q });

      const summary = await store.workspaceSummary();
      const mine = summary.find((w) => w.id === f.ws);
      assert.ok(mine);
      assert.deepEqual(
        { ...mine, createdAt: undefined },
        { id: f.ws, name: "Ops fixture traders", planCode: null, planVersion: null, priceMonthlyInr: null, memberCount: 1, createdAt: undefined, sandbox: false, demo: false },
      );
      assert.ok(mine.createdAt instanceof Date);
      assert.equal(summary.find((w) => w.id === f.demoWs)?.demo, true);

      const usage = await store.usage(month);
      const myUsage = Object.fromEntries(usage.filter((u) => u.workspaceId === f.ws).map((u) => [u.key, u.value]));
      assert.deepEqual(myUsage, { ai_calls_month: 3, ai_tokens_month: 1234, captures_month: 1, events: 1, imports_month: 1, mcp_keys: 1, members: 1 });
      assert.deepEqual(Object.keys(myUsage).sort(), [...OPS_USAGE_KEYS]);
      const demoUsage = usage.filter((u) => u.workspaceId === f.demoWs);
      assert.equal(demoUsage.length, OPS_USAGE_KEYS.length, "every workspace gets every key");
      assert.ok(demoUsage.every((u) => u.value === 0));
      assert.equal(usage.length, summary.length * OPS_USAGE_KEYS.length, "one row per workspace and key");

      const ai = (await store.aiUsage(today, today)).filter((r) => r.workspaceId === f.ws);
      assert.deepEqual(ai, [{ workspaceId: f.ws, day: today, purpose: "import_extract", model: "simulator", inputTokens: 1000, outputTokens: 234, calls: 3 }]);

      const storage = await store.storageBytes();
      assert.ok((storage.find((s) => s.workspaceId === f.ws)?.bytes ?? 0) > 0);
      assert.equal(storage.find((s) => s.workspaceId === f.demoWs)?.bytes, 0, "an empty copy holds no rows");

      const jobs = (await store.jobStats()).filter((j) => j.kind === f.kind);
      assert.deepEqual(
        jobs.map((j) => ({ ...j, oldestAgeSeconds: j.oldestAgeSeconds >= 7_000 && j.oldestAgeSeconds < 7_300 })),
        [
          { kind: f.kind, state: "failed", count: 2, oldestAgeSeconds: true, failures24h: { lease_expired: 1, pg_42501: 1 } },
          { kind: f.kind, state: "queued", count: 1, oldestAgeSeconds: true, failures24h: {} },
        ],
      );

      const demo = await store.demoStats();
      assert.ok(demo.count >= 1);
      assert.ok(demo.oldestAgeSeconds !== null && demo.oldestAgeSeconds >= 0);
      assert.ok(demo.bytes >= 0);

      // Every row of every read function, as the database returns it, holds none of the fixture's personal text.
      const raw: unknown[] = [];
      const calls: [string, unknown[]][] = [
        ["SELECT * FROM ops_workspace_summary()", []],
        ["SELECT * FROM ops_usage($1::date)", [`${month}-01`]],
        ["SELECT * FROM ops_ai_usage($1::date, $1::date)", [today]],
        ["SELECT * FROM ops_storage_bytes()", []],
        ["SELECT * FROM ops_job_stats()", []],
        ["SELECT * FROM ops_demo_stats()", []],
        ["SELECT * FROM ops_plan_requests(NULL)", []],
        ["SELECT * FROM ops_workspace_charges($1::date)", [`${month}-01`]],
        ["SELECT * FROM ops_usage_counters($1::date)", [`${month}-01`]],
        ["SELECT * FROM ops_go_live_facts()", []],
      ];
      for (const [sql, params] of calls) raw.push((await q(sql, params)).rows);
      assert.equal(calls.length, Object.keys(ALLOW_LIST).length - WRITE_FUNCTIONS.length, "every read function is checked");
      const text = JSON.stringify(raw);
      for (const s of f.secrets) assert.ok(!text.includes(s), `ops_ results must not contain ${s}`);
    });
  } finally {
    await pool.end();
  }
});

test("ops_ai_usage refuses an empty, reversed or over-long range, and the store refuses malformed input", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q, fails) => {
      await q("SET LOCAL ROLE ap_ops");
      await fails("SELECT * FROM ops_ai_usage('2026-12-02', '2026-12-01')", [], "22023");
      await fails("SELECT * FROM ops_ai_usage('2026-01-01', '2027-01-03')", [], "22023");
      await fails("SELECT * FROM ops_ai_usage(NULL, '2026-12-01')", [], "22023");
      // 367 days inclusive is the longest range allowed.
      assert.equal(typeof (await q("SELECT count(*)::int AS n FROM ops_ai_usage('2026-01-01', '2027-01-02')")).rows[0]?.n, "number");
      assert.deepEqual((await q("SELECT * FROM ops_usage(NULL)")).rows, [], "STRICT: no month, no rows");
      const store = createOpsPgStore({ query: q });
      await assert.rejects(store.usage("2026-13"), /YYYY-MM/);
      await assert.rejects(store.aiUsage("2026-02-30", "2026-03-01"), /YYYY-MM-DD/);
      await assert.rejects(store.queueDemoPurge("not-a-uuid"), /UUID/);
    });
  } finally {
    await pool.end();
  }
});

test("CR1-P12: ops_queue_demo_purge queues the demo purge job and writes exactly one ops_audit row; ops_audit refuses UPDATE and DELETE", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q, fails) => {
      const f = await fixture(q);
      const op = await addOperator(q);
      const before = Number((await q("SELECT count(*) AS n FROM ops_audit")).rows[0]?.n);
      await q("SET LOCAL ROLE ap_ops");
      const store = createOpsPgStore({ query: q });
      const jobId = await store.queueDemoPurge(op);
      const audit = (await q("SELECT operator_id, action, target_kind, target_id, before, after FROM ops_audit WHERE operator_id = $1::uuid", [op])).rows;
      assert.equal(audit.length, 1, "exactly one ops_audit row for the operator");
      assert.equal(Number((await q("SELECT count(*) AS n FROM ops_audit")).rows[0]?.n), before + 1, "and one row in all");
      const row = audit[0];
      assert.deepEqual({ ...row, after: undefined }, { operator_id: op, action: "demo_purge_queued", target_kind: "job", target_id: jobId, before: null, after: undefined });
      const target = (row?.after as { workspace_id?: string; queue?: string } | undefined) ?? {};
      assert.equal(target.queue, DEMO_CLEANUP_QUEUE);
      // ap_ops cannot change or remove the row.
      await fails("UPDATE ops_audit SET action = 'nothing' WHERE operator_id = $1::uuid", [op], "42501");
      await fails("DELETE FROM ops_audit WHERE operator_id = $1::uuid", [op], "42501");
      await q("RESET ROLE");
      await fails("UPDATE ops_audit SET action = 'nothing' WHERE operator_id = $1::uuid", [op], "23000");
      await fails("DELETE FROM ops_audit WHERE operator_id = $1::uuid", [op], "23000");
      // The job is the existing hourly purge job, queued now in a workspace that is not a Demo_Copy.
      const job = (await q("SELECT j.workspace_id, j.queue, j.status, j.idempotency_key, w.demo_expires_at FROM jobs j JOIN workspaces w ON w.id = j.workspace_id WHERE j.id = $1::uuid", [jobId])).rows[0];
      assert.deepEqual({ ...job, workspace_id: undefined }, { workspace_id: undefined, queue: DEMO_CLEANUP_QUEUE, status: "queued", idempotency_key: `ops:${jobId}`, demo_expires_at: null });
      assert.equal(job?.workspace_id, target.workspace_id);
      assert.notEqual(job?.workspace_id, f.demoWs);
    });
  } finally {
    await pool.end();
  }
});

test("ops_queue_demo_purge refuses a disabled or unknown operator and then writes no audit row", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q, fails) => {
      const disabled = await addOperator(q, { disabled: true });
      await q("SET LOCAL ROLE ap_ops");
      await fails("SELECT ops_queue_demo_purge($1::uuid)", [disabled], "42501");
      await fails("SELECT ops_queue_demo_purge($1::uuid)", [randomUUID()], "42501");
      assert.equal((await q("SELECT count(*)::int AS n FROM ops_audit WHERE operator_id = $1::uuid", [disabled])).rows[0]?.n, 0);
    });
  } finally {
    await pool.end();
  }
});

test("ops_storage_bytes counts every table with a workspace_id, and its owner may read exactly those plus what the functions need", { skip }, async () => {
  const pool = await openPool();
  try {
    const src = String((await pool.query("SELECT prosrc FROM pg_proc WHERE proname = 'ops_storage_bytes'")).rows[0]?.prosrc);
    const listed = [...(/ARRAY\[([\s\S]*?)\]/.exec(src)?.[1] ?? "").matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
    const tenant = (
      await pool.query(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid " +
          "WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attname = 'workspace_id' AND NOT a.attisdropped ORDER BY 1",
      )
    ).rows.map((r) => String(r.relname));
    assert.deepEqual(listed, tenant, "the storage list is every tenant table");
    const readable = (
      await pool.query(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v') " +
          "AND has_table_privilege('ap_ops_definer', c.oid, 'SELECT') ORDER BY 1",
      )
    ).rows.map((r) => String(r.relname));
    // The plan tables (0036): the definer functions copy a published version and a published charge.
    assert.deepEqual(readable, [...tenant, "operators", "workspaces", "plans", "plan_limits", "service_charges"].sort());
    const writes = (
      await pool.query(
        "SELECT c.relname, p.priv FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS p (priv) " +
          "WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND has_table_privilege('ap_ops_definer', c.oid, p.priv) ORDER BY 1, 2",
      )
    ).rows;
    // 0040: ops_set_live writes go_live_events and the workspace's audit_log row.
    assert.deepEqual(writes, [
      { relname: "audit_log", priv: "INSERT" },
      { relname: "go_live_events", priv: "INSERT" },
      { relname: "jobs", priv: "INSERT" },
      { relname: "ops_audit", priv: "INSERT" },
      // 0043: an Operator's reset link for a workspace owner (ops_issue_owner_reset).
      { relname: "password_reset_tokens", priv: "INSERT" },
      { relname: "workspace_charges", priv: "INSERT" },
      { relname: "workspace_plans", priv: "INSERT" },
    ]);
    // Column grants (0036): closing a workspace's plan row, and closing a plan request; (0040) a workspace's sandbox and
    // live_since, for ops_set_live. Nothing else may be changed.
    const columns = (
      await pool.query(
        "SELECT table_name, string_agg(column_name, ',' ORDER BY column_name) AS cols FROM information_schema.column_privileges " +
          "WHERE grantee = 'ap_ops_definer' AND privilege_type = 'UPDATE' GROUP BY 1 ORDER BY 1",
      )
    ).rows;
    assert.deepEqual(columns, [
      { table_name: "plan_requests", cols: "closed_at,closed_by,operator_note,status" },
      { table_name: "workspace_plans", cols: "ended_at" },
      { table_name: "workspaces", cols: "live_since,sandbox" },
    ]);
  } finally {
    await pool.end();
  }
});
