// Postgres tests for the Kiro Lab (CR-01 task 42.2): CR1-R45.2, CR1-R45.3, CR-A01, CR1-R57.2, AC-R19, AC-R12.4a, AC-R13.2b.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations up to 0031 applied, a role that may SET ROLE ap_app). Needs `pg`.
// - Token logging: each answered call is one upsert into ai_usage_calls per workspace, day, purpose and model, under RLS; the
//   Gateway writes it; the Admin reads see it; the demo purge removes it.
// - The sandbox: made once from the seed, reused for 24 hours, then replaced; no user; the MCP key stored as a hash only.
// - The MCP run: the real MCP_Server over the Postgres adapters, with the sandbox's key. `today` returns follow-ups, and the
//   withdrawn Ananya Rao is only { "status": "withdrawn" }; nothing of her reaches the answer.
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { createSqlBudgetStore } from "../../src/platform/ai-gateway/budget-store.ts";
import { createGateway, type Purpose } from "../../src/platform/ai-gateway/index.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { loadAiTokenTotals, loadAiUsage } from "../../src/views/ai-usage-store.ts";
import { usageWindow } from "../../src/views/admin-ai-usage.ts";
import { createLabKeyStore, ensureLabSandbox, labSandboxIds, labWindow, LAB_SANDBOX_GRACE_MS, LAB_SANDBOX_SUFFIX } from "../../src/views/lab-sandbox-store.ts";
import { labRunAction, NO_TOKENS_NOTE, WITHDRAWN_QUERY, type LabRunDeps } from "../../src/views/lab-mcp.ts";
import { createMcpServer, BAD_KEY_MESSAGE } from "../../mcp/server.ts";
import { createPgMcpScope } from "../../mcp/pg-adapters.ts";
import { asRole, hasCode, newWorkspace, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";

// A fresh master key per run, so the sandbox ids of an earlier run in the same database are never met here.
const MASTER = `test-kiro-lab-${randomUUID()}-${randomUUID()}`;
const HOUR = 3_600_000;
/** A timestamptz as pg returns it (a Date), in milliseconds. String(Date) would drop the milliseconds. */
const ms = (v: unknown): number => (v instanceof Date ? v.getTime() : new Date(String(v)).getTime());
const q = async (pool: Pool, ws: string, sql: string, params: unknown[] = []): Promise<Row[]> => (await asRole(pool, "ap_app", ws, (run) => run(sql, params))).rows;

test("token logging: one upsert per call into ai_usage_calls, per purpose and model, inside the workspace only (CR-A01)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = createPgTx(pool as unknown as PgPool).client;
    const ws = await newWorkspace(pool, "ai-usage-calls");
    const other = await newWorkspace(pool, "ai-usage-calls-other");
    const ctx = { workspaceId: ws, clockOffsetDays: 0 };
    const store = createSqlBudgetStore(client);
    await store.recordCall?.(ctx, { purpose: "chat_extract", model: "anthropic.m", inputTokens: 1200, outputTokens: 300 });
    await store.recordCall?.(ctx, { purpose: "chat_extract", model: "anthropic.m", inputTokens: 800, outputTokens: 100 });
    await store.recordCall?.(ctx, { purpose: "card_read", model: "simulator", inputTokens: 25, outputTokens: 0 });
    await store.recordCall?.({ workspaceId: other, clockOffsetDays: 0 }, { purpose: "chat_extract", model: "anthropic.m", inputTokens: 5, outputTokens: 5 });

    const rows = await q(pool, ws, "SELECT purpose, model, input_tokens, output_tokens, calls, day = (now() AT TIME ZONE 'utc')::date AS today FROM ai_usage_calls WHERE workspace_id = $1::uuid ORDER BY purpose", [ws]);
    assert.deepEqual(
      rows.map((r) => [r.purpose, r.model, Number(r.input_tokens), Number(r.output_tokens), Number(r.calls), r.today]),
      [
        ["card_read", "simulator", 25, 0, 1, true],
        ["chat_extract", "anthropic.m", 2000, 400, 2, true],
      ],
      "one row per purpose and model, each call counted once",
    );
    assert.equal((await q(pool, other, "SELECT count(*) AS n FROM ai_usage_calls WHERE workspace_id = $1::uuid", [ws]))[0]?.n, "0", "RLS: another workspace sees none of it");
    await assert.rejects(q(pool, ws, "DELETE FROM ai_usage_calls WHERE workspace_id = $1::uuid", [ws]), hasCode("42501"), "ap_app cannot delete usage");

    const w = usageWindow(new Date());
    const usage = await loadAiUsage(client, ws, w);
    assert.deepEqual(usage.purposes, [
      { purpose: "card_read", model: "simulator", inputTokens: 25, outputTokens: 0, calls: 1 },
      { purpose: "chat_extract", model: "anthropic.m", inputTokens: 2000, outputTokens: 400, calls: 2 },
    ]);
    assert.deepEqual(await loadAiTokenTotals(client, ws), { input: 2025, output: 400 });
  } finally {
    await pool.end();
  }
});

test("the Gateway writes the call next to the daily budget: purpose, model simulator, all input tokens", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = createPgTx(pool as unknown as PgPool).client;
    const ws = await newWorkspace(pool, "gateway-usage-calls");
    const schema = { safeParse: (v: unknown) => ({ success: true as const, data: v as { facts: never[] } }) };
    const purpose: Purpose<{ facts: never[] }> = { name: "note_summarise", systemPrompt: "Summarise the note in the data block.", schema };
    const gw = createGateway({
      text: new SimulatorText({ note_summarise: { facts: [] } }),
      purposes: { note_summarise: purpose },
      budget: createSqlBudgetStore(client),
      dailyTokenBudget: 100_000,
      record: async () => undefined,
      clockMs: () => 0,
    });
    await gw.run("note_summarise", { sources: [{ id: "n1", text: "Met at the booth, wants the catalogue." }] }, { workspaceId: ws, clockOffsetDays: 0 });
    const call = (await q(pool, ws, "SELECT purpose, model, input_tokens, output_tokens, calls FROM ai_usage_calls WHERE workspace_id = $1::uuid", [ws]))[0];
    const budget = (await q(pool, ws, "SELECT tokens FROM ai_usage WHERE workspace_id = $1::uuid", [ws]))[0];
    assert.ok(call && budget);
    assert.deepEqual([call.purpose, call.model, Number(call.output_tokens), Number(call.calls)], ["note_summarise", "simulator", 0, 1]);
    assert.equal(Number(call.input_tokens), Number(budget.tokens), "the budget total and the detail agree");
  } finally {
    await pool.end();
  }
});

test("the demo purge removes an expired copy's ai_usage_calls rows (migration 0031)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = randomUUID();
    await asRole(pool, "ap_app", ws, async (run) => {
      await run("INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at, sandbox) VALUES ($1::uuid, 'purge-usage', 'k1', now() - interval '1 hour', true)", [ws]);
      await run("INSERT INTO ai_usage_calls (workspace_id, day, purpose, model, input_tokens, output_tokens, calls) VALUES ($1::uuid, current_date, 'chat_extract', 'simulator', 10, 0, 1)", [ws]);
      await run("INSERT INTO ai_usage (workspace_id, day, tokens) VALUES ($1::uuid, current_date, 10)", [ws]);
    });
    const counts = (await q(pool, ws, "SELECT purge_demo_workspace($1::uuid) AS counts", [ws]))[0]?.counts as Record<string, number>;
    assert.equal(counts.ai_usage_calls, 1);
    assert.equal(counts.ai_usage, 1);
    assert.equal(counts.workspaces, 1);
    assert.equal((await q(pool, ws, "SELECT count(*) AS n FROM ai_usage_calls WHERE workspace_id = $1::uuid", [ws]))[0]?.n, "0");
  } finally {
    await pool.end();
  }
});

test("the sandbox is made once from the seed, reused for 24 hours, then replaced; it has no user and a hashed key", { skip }, async () => {
  const pool = await openPool("ap_app");
  const admin = await openPool();
  try {
    const tx = createPgTx(pool as unknown as PgPool);
    const t0 = new Date();
    const made = await ensureLabSandbox({ tx, masterKey: MASTER, system: () => t0 });
    assert.equal(made.reused, false);
    assert.deepEqual({ workspaceId: made.workspaceId, key: made.key }, labSandboxIds(MASTER, labWindow(t0)));
    const ws = made.workspaceId;

    const again = await ensureLabSandbox({ tx, masterKey: MASTER, system: () => t0 });
    assert.deepEqual([again.workspaceId, again.reused], [ws, true]);
    const later = await ensureLabSandbox({ tx, masterKey: MASTER, system: () => new Date(t0.getTime() + 23 * HOUR) });
    assert.deepEqual([later.workspaceId, later.reused], [ws, true], "still used 23 hours on, across the UTC day boundary");
    const next = await ensureLabSandbox({ tx, masterKey: MASTER, system: () => new Date(t0.getTime() + 24 * HOUR + 60_000) });
    assert.equal(next.reused, false);
    assert.notEqual(next.workspaceId, ws, "a new sandbox after 24 hours");

    const w = (await q(pool, ws, "SELECT name, sandbox, demo_expires_at FROM workspaces WHERE id = $1::uuid", [ws]))[0];
    assert.ok(w);
    assert.ok(String(w.name).endsWith(LAB_SANDBOX_SUFFIX));
    assert.equal(w.sandbox, true);
    assert.equal(ms(w.demo_expires_at), t0.getTime() + 24 * HOUR + LAB_SANDBOX_GRACE_MS, "purged like a demo copy, one hour after the 24");
    assert.equal(made.usableUntil, new Date(t0.getTime() + 24 * HOUR).toISOString());
    const users = (await admin.query("SELECT count(*) AS n FROM users WHERE home_workspace_id = $1::uuid", [ws])).rows[0];
    assert.equal(users?.n, "0", "nobody can sign in to the sandbox");
    const members = await q(pool, ws, "SELECT role FROM members WHERE workspace_id = $1::uuid", [ws]);
    assert.deepEqual(members.map((m) => m.role), ["owner"], "the seed's captures need a member row");

    const ananya = await q(pool, ws, "SELECT status FROM people WHERE workspace_id = $1::uuid AND display_name = 'Ananya Rao'", [ws]);
    assert.deepEqual(ananya, [{ status: "withdrawn" }], "the seed's withdrawal case was applied");

    const keys = await q(pool, ws, "SELECT token_hash, expires_at, revoked_at FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'mcp_key'", [ws]);
    assert.equal(keys.length, 1);
    assert.ok(Buffer.from(keys[0]?.token_hash as Buffer).equals(hashToken(made.key)), "only the key's hash is stored");
    assert.equal(ms(keys[0]?.expires_at), t0.getTime() + 24 * HOUR + LAB_SANDBOX_GRACE_MS);
    const audit = await q(pool, ws, "SELECT action, actor, after::text AS after FROM audit_log WHERE workspace_id = $1::uuid AND action IN ('mcp_key.create', 'demo.create') ORDER BY action", [ws]);
    assert.deepEqual(audit.map((a) => a.action), ["demo.create", "mcp_key.create"]);
    assert.ok(audit.every((a) => !String(a.after).includes(made.key)), "the audit rows never hold the key");

    // Two runs that make the same day's sandbox at once both end up on one workspace.
    const t3 = new Date(t0.getTime() + 3 * 24 * HOUR);
    const [a, b] = await Promise.all([ensureLabSandbox({ tx, masterKey: MASTER, system: () => t3 }), ensureLabSandbox({ tx, masterKey: MASTER, system: () => t3 })]);
    assert.equal(a.workspaceId, b.workspaceId);
    assert.deepEqual([a.reused, b.reused].sort(), [false, true]);
  } finally {
    await pool.end();
    await admin.end();
  }
});

test("the MCP run: today returns follow-ups and the withdrawn person reaches the power only as { status: withdrawn }", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const tx = createPgTx(pool as unknown as PgPool);
    const master = `${MASTER}-run`;
    let sandboxId = "";
    const deps: LabRunDeps = {
      async open() {
        const s = await ensureLabSandbox({ tx, masterKey: master });
        sandboxId = s.workspaceId;
        const server = createMcpServer({ keys: createLabKeyStore(tx.client, s.workspaceId), scope: createPgMcpScope({ pool: pool as unknown as PgPool, masterKey: master, appBaseUrl: "http://localhost:3000", sandboxMode: false }) });
        return { server, key: s.key, tokens: () => loadAiTokenTotals(tx.client, s.workspaceId) };
      },
    };
    const failures: unknown[] = [];
    const r = await labRunAction(deps, (_w, e) => void failures.push(e));
    assert.deepEqual(failures, []);
    assert.equal(r.status, 200);
    if (r.status !== 200) return;
    const [today, expo, withdrawn] = r.body.calls;
    assert.equal(today?.tool, "today");
    assert.ok(Number(today?.result.followUpsDue) > 0, `today returns follow-ups: ${JSON.stringify(today?.result)}`);
    assert.match(String(today?.result.sentence), /follow-up this week/);
    assert.equal(expo?.tool, "search_people");
    const expoHits = expo?.result.hits as Record<string, unknown>[];
    assert.ok(expoHits.some((h) => h.status === "active" && h.name === "Rohan Mehta" && (h.events as string[]).includes("Mumbai Stationery Expo")), JSON.stringify(expoHits));
    assert.deepEqual(withdrawn?.args, { query: WITHDRAWN_QUERY });
    assert.deepEqual(withdrawn?.result, { hits: [{ status: "withdrawn" }] }, "the withdrawn person is only her status");
    const answer = JSON.stringify(r.body);
    for (const t of ["Ananya", "Rao", "ananya.rao@lotus-trust.example.com", "99999 01050", "9999901050"]) assert.ok(!answer.includes(t), `no ${t} in the answer`);
    assert.deepEqual(r.body.tokens, { input: 0, output: 0, note: NO_TOKENS_NOTE }, "no AI call: 0 tokens");
    assert.ok(r.body.injectionFindings.every((f) => f.decision === "pass"));

    // The server checked the key against the sandbox's stored hash: any other key is refused before a tool runs.
    const server = createMcpServer({ keys: createLabKeyStore(tx.client, sandboxId), scope: createPgMcpScope({ pool: pool as unknown as PgPool, masterKey: master, appBaseUrl: "http://localhost:3000", sandboxMode: false }) });
    const otherDay = labSandboxIds(master, labWindow(new Date()) + 5).key;
    assert.deepEqual(await server.call(otherDay, "today"), { ok: false, kind: "auth", message: BAD_KEY_MESSAGE });
  } finally {
    await pool.end();
  }
});
