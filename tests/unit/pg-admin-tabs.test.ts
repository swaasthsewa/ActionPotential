// Postgres tests for the /admin tabs of CR-01 tasks 52.3 and 52.4: CR1-R51.2, CR1-R51.3, original task 34 (AC-R14.4b, AC-R19.3),
// AC-R33.9, AC-R12.7. Revoke (migration 0027): the resolver and the MCP_Server refuse a revoked key with the reason, one audit row,
// another workspace cannot revoke it, ap_app may set revoked_at only. The audit reads: action, person and date filters, paging
// at 50, the member's role, workspace isolation. The AI usage reads and the export search.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app).
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { recordAudit } from "../../src/platform/audit/index.ts";
import { KEY_NOT_FOUND_MESSAGE, checkMcpKey, createMcpKey, revokeMcpKey, verifyMcpKey } from "../../src/modules/mcp-key/index.ts";
import { createPgMcpKeyStore } from "../../src/modules/mcp-key/pg-store.ts";
import { createMcpServer, REVOKED_KEY_MESSAGE } from "../../mcp/server.ts";
import { lookupOnlyKeys } from "../../mcp/pg-adapters.ts";
import { loadAuditPage } from "../../src/views/audit-store.ts";
import { AUDIT_PAGE_SIZE, parseAuditQuery } from "../../src/views/admin-audit.ts";
import { loadAiUsage } from "../../src/views/ai-usage-store.ts";
import { usageWindow } from "../../src/views/admin-ai-usage.ts";
import { findPeopleForExport } from "../../src/views/export-picker-store.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { asRole, hasCode, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

/** The production shape: the lookups run on the autocommitting pool, workspace work in one transaction per call. */
const poolClient = (pool: Pool): TxClient => ({ query: (sql, params) => pool.query(sql, params), scoped: createPgTx(pool as unknown as PgPool).client.scoped });
const txClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const count = async (pool: Pool, ws: string, sql: string, params: unknown[] = []): Promise<number> =>
  asRole(pool, "ap_app", ws, async (q) => Number((await q(sql, [ws, ...params])).rows[0].n));

test("a revoked key is refused by the resolver and by the MCP_Server with the reason; one audit row is written", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const store = createPgMcpKeyStore(poolClient(pool));
    const ws = await newWorkspace(pool, "admin-revoke");
    const owner = { workspaceId: ws, role: "owner" as const, userId: randomUUID() };
    const made = await createMcpKey(store, owner);
    assert.ok(made.ok);
    if (!made.ok) return;
    const [key] = await store.list(ws);
    assert.equal(key.revokedAt, null);
    assert.deepEqual(await checkMcpKey(store, made.key), { ok: true, workspaceId: ws });

    assert.deepEqual(await revokeMcpKey(store, owner, key.id), { ok: true });
    assert.equal(await verifyMcpKey(store, made.key), null, "resolve_public_token skips the revoked row");
    assert.deepEqual(await checkMcpKey(store, made.key), { ok: false, reason: "revoked" });
    const direct = await pool.query("SELECT workspace_id FROM resolve_public_token($1::bytea, 'mcp_key')", [hashToken(made.key)]);
    assert.equal(direct.rows.length, 0);

    let scoped = 0;
    const server = createMcpServer({ keys: lookupOnlyKeys(createPgMcpKeyStore(poolClient(pool))), scope: async () => (scoped++, Promise.reject(new Error("no scope for a revoked key"))) });
    assert.deepEqual(await server.call(made.key, "today"), { ok: false, kind: "auth", message: REVOKED_KEY_MESSAGE });
    assert.equal(scoped, 0);

    assert.equal(await count(pool, ws, "SELECT count(*) AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'mcp_key.revoke' AND entity_id = $2", [key.id]), 1);
    const audit = await asRole(pool, "ap_app", ws, async (q) => (await q("SELECT actor, before, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'mcp_key.revoke'", [ws])).rows[0]);
    assert.equal(audit.actor, owner.userId);
    assert.ok(!JSON.stringify(audit).includes(made.key) && !JSON.stringify(audit).includes(hashToken(made.key).toString("hex")), "no key or hash in the audit row");

    // A second revoke finds no active key and writes nothing more.
    assert.deepEqual(await revokeMcpKey(store, owner, key.id), { ok: false, reason: "not_found", message: KEY_NOT_FOUND_MESSAGE });
    assert.equal(await count(pool, ws, "SELECT count(*) AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'mcp_key.revoke'"), 1);

    // A new key can be made after a revoke; the revoked row stays listed and stays revoked.
    const again = await createMcpKey(store, owner);
    assert.ok(again.ok);
    if (!again.ok) return;
    assert.equal(again.replaced, false);
    const listed = await store.list(ws);
    assert.deepEqual(listed.map((k) => k.revokedAt === null), [true, false], "active first");
    assert.deepEqual(await checkMcpKey(store, again.key), { ok: true, workspaceId: ws });
    assert.deepEqual(await checkMcpKey(store, made.key), { ok: false, reason: "revoked" });
  } finally {
    await pool.end();
  }
});

test("another workspace cannot revoke a key, one active key per workspace still holds, and ap_app may set revoked_at only", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const store = createPgMcpKeyStore(poolClient(pool));
    const a = await newWorkspace(pool, "admin-revoke-a");
    const b = await newWorkspace(pool, "admin-revoke-b");
    const made = await createMcpKey(store, { workspaceId: a, role: "owner", userId: randomUUID() });
    assert.ok(made.ok);
    if (!made.ok) return;
    const [key] = await store.list(a);
    assert.deepEqual(await store.list(b), [], "RLS: b sees none of a's keys");
    assert.deepEqual(await store.revoke(b, "intruder", key.id), { revoked: false });
    assert.deepEqual(await checkMcpKey(store, made.key), { ok: true, workspaceId: a });
    assert.equal(await count(pool, b, "SELECT count(*) AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'mcp_key.revoke'"), 0);

    // The column grant: the app role may not rewrite the hash or the kind.
    await assert.rejects(() => asRole(pool, "ap_app", a, (q) => q("UPDATE public_tokens SET token_hash = $2 WHERE workspace_id = $1::uuid AND kind = 'mcp_key'", [a, hashToken(randomUUID())])), hasCode("42501"));
    // Only an mcp_key row may carry revoked_at.
    await assert.rejects(
      () => asRole(pool, "ap_app", a, (q) => q("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id, revoked_at) VALUES ($1::uuid, $2, 'receipt', $1::uuid, now())", [a, hashToken(randomUUID())])),
      hasCode("23514"),
    );
    // Still one active key per workspace; a revoked one does not count.
    await assert.rejects(() => asRole(pool, "ap_app", a, (q) => q("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'mcp_key', $1::uuid)", [a, hashToken(randomUUID())])), hasCode("23505"));
    await store.revoke(a, "owner", key.id);
    await asRole(pool, "ap_app", a, (q) => q("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'mcp_key', $1::uuid)", [a, hashToken(randomUUID())]));
    // mcp_key_revoked answers a boolean and nothing else.
    const r = await pool.query("SELECT * FROM mcp_key_revoked($1::bytea) AS revoked", [hashToken(made.key)]);
    assert.deepEqual(Object.keys(r.rows[0]), ["revoked"]);
    assert.equal(r.rows[0].revoked, true);
  } finally {
    await pool.end();
  }
});

/** Writes one audit row at a fixed time through recordAudit, as the App does. */
async function audit(client: TxClient, ws: string, at: string, entry: { actor: string; action: string; entity: string; entityId?: string; before?: unknown; after?: unknown }): Promise<void> {
  await withWorkspace(client, ws, (tx) => recordAudit(tx, { workspaceId: ws, clockOffsetDays: 0 }, entry, () => new Date(at)));
}

test("audit reads: newest first, masked as stored, filtered by action, person and dates, paged at 50, one workspace only", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = txClient(pool);
    const a = await newWorkspace(pool, "admin-audit-a");
    const b = await newWorkspace(pool, "admin-audit-b");
    await asRole(pool, "ap_app", a, (q) => q("UPDATE workspaces SET timezone = 'Asia/Kolkata' WHERE id = $1::uuid", [a]));
    // A signed-up owner: the users row is written as the admin role (ap_app has no grant on users), the member row as ap_app.
    const admin = await openPool();
    const email = `owner-${randomUUID().slice(0, 8)}@example.test`;
    let ownerId: string;
    try {
      ownerId = String((await admin.query("INSERT INTO users (email, password_hash, home_workspace_id) VALUES ($1, 'x', $2::uuid) RETURNING id", [email, a])).rows[0].id);
    } finally {
      await admin.end();
    }
    await asRole(pool, "ap_app", a, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'owner')", [a, ownerId]));
    const staffId = String((await asRole(pool, "ap_app", a, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'staff') RETURNING id", [a]))).rows[0].id);
    const person = randomUUID();
    await audit(client, a, "2026-12-01T05:00:00.000Z", { actor: ownerId, action: "settings.update", entity: "workspace", entityId: a, before: { name: "Old" }, after: { name: "New", stallWindowDays: 30 } });
    await audit(client, a, "2026-12-01T06:00:00.000Z", { actor: staffId, action: "event.create", entity: "event", entityId: randomUUID() });
    await audit(client, a, "2026-12-02T05:00:00.000Z", { actor: `person:${person}`, action: "person.withdraw", entity: "person", entityId: person, after: { status: "withdrawn", email: "asha@example.test" } });
    await audit(client, a, "2026-12-03T05:00:00.000Z", { actor: "system", action: "draft.block", entity: "draft", entityId: randomUUID(), after: { status: "blocked", person } });
    // 18:45 UTC on 3 Dec is 00:15 on 4 Dec in Asia/Kolkata: the date filters read the workspace's own days.
    await audit(client, a, "2026-12-03T18:45:00.000Z", { actor: "mcp", action: "draft.create", entity: "draft", entityId: randomUUID(), after: { status: "waiting" } });
    await audit(client, b, "2026-12-03T05:00:00.000Z", { actor: "system", action: "draft.block", entity: "draft", entityId: randomUUID() });

    const all = await loadAuditPage(client, a, parseAuditQuery({}));
    assert.equal(all.timeZone, "Asia/Kolkata");
    assert.deepEqual(all.rows.map((r) => r.action), ["draft.create", "draft.block", "person.withdraw", "event.create", "settings.update"], "newest first, a's rows only");
    assert.equal(all.hasMore, false);
    assert.equal(all.rows[4].actorRole, "owner", "the member's role is joined by user id");
    assert.equal(all.rows[4].actorEmail, email, "an active member is named by their sign-in email");
    assert.equal(all.rows[3].actorRole, "staff", "and by member id");
    assert.equal(all.rows[3].actorEmail, null, "no users row, no email");
    assert.equal(all.rows[1].actorRole, null);
    assert.equal(all.rows[2].actorEmail, null, "a visitor is never named");
    assert.deepEqual(all.rows[2].after, { status: "withdrawn", email: "[masked]" }, "returned as stored, masked");
    assert.deepEqual(all.rows[4].before, { name: "[masked]" });

    assert.deepEqual((await loadAuditPage(client, a, parseAuditQuery({ action: "draft." }))).rows.map((r) => r.action), ["draft.create", "draft.block"]);
    assert.deepEqual((await loadAuditPage(client, a, parseAuditQuery({ action: "draft.block" }))).rows.map((r) => r.action), ["draft.block"]);
    assert.deepEqual((await loadAuditPage(client, a, parseAuditQuery({ action: "person." }))).rows.map((r) => r.action), ["person.withdraw"]);
    assert.deepEqual((await loadAuditPage(client, a, parseAuditQuery({ person }))).rows.map((r) => r.action), ["draft.block", "person.withdraw"], "the row about the person and the draft naming them");
    assert.deepEqual((await loadAuditPage(client, a, parseAuditQuery({ from: "2026-12-02", to: "2026-12-03" }))).rows.map((r) => r.action), ["draft.block", "person.withdraw"]);
    assert.deepEqual((await loadAuditPage(client, a, parseAuditQuery({ from: "2026-12-04" }))).rows.map((r) => r.action), ["draft.create"], "00:15 on 4 Dec in the workspace zone");
    assert.deepEqual((await loadAuditPage(client, a, parseAuditQuery({ to: "2026-12-01" }))).rows.map((r) => r.action), ["event.create", "settings.update"]);

    const onlyB = await loadAuditPage(client, b, parseAuditQuery({}));
    assert.deepEqual(onlyB.rows.map((r) => r.action), ["draft.block"], "b sees only its own row");
    assert.equal(onlyB.timeZone, "Asia/Kolkata", "the default zone");
  } finally {
    await pool.end();
  }
});

test("audit paging: 50 rows a page, then the rest, with no row on two pages", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = txClient(pool);
    const ws = await newWorkspace(pool, "admin-audit-paging");
    const total = AUDIT_PAGE_SIZE + 7;
    for (let i = 0; i < total; i++) {
      const at = new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString();
      await audit(client, ws, at, { actor: "system", action: i % 2 === 0 ? "import.start" : "event.create", entity: "import", entityId: `e${i}` });
    }
    const p1 = await loadAuditPage(client, ws, parseAuditQuery({}));
    const p2 = await loadAuditPage(client, ws, parseAuditQuery({ page: "2" }));
    assert.equal(p1.rows.length, AUDIT_PAGE_SIZE);
    assert.equal(p1.hasMore, true);
    assert.equal(p2.rows.length, 7);
    assert.equal(p2.hasMore, false);
    assert.equal(p1.rows[0].entityId, `e${total - 1}`, "newest first");
    assert.equal(new Set([...p1.rows, ...p2.rows].map((r) => r.id)).size, total);
    const imports = await loadAuditPage(client, ws, parseAuditQuery({ action: "import." }));
    assert.equal(imports.rows.length, Math.ceil(total / 2));
    assert.ok(imports.rows.every((r) => r.action === "import.start"));
    // "_" in a code is matched as itself: "import_" is not a prefix of "import.start".
    assert.equal((await loadAuditPage(client, ws, { page: 1, action: "import_", person: null, from: null, to: null })).rows.length, 0);
  } finally {
    await pool.end();
  }
});

test("AI usage reads: 14 UTC days of tokens, facts per AI purpose and drafts, this workspace only", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = txClient(pool);
    const ws = await newWorkspace(pool, "admin-ai-usage");
    const other = await newWorkspace(pool, "admin-ai-usage-other");
    const w = usageWindow(new Date());
    await asRole(pool, "ap_app", ws, async (q) => {
      await q("INSERT INTO ai_usage (workspace_id, day, tokens) VALUES ($1::uuid, $2::date, 1200), ($1::uuid, $3::date, 300), ($1::uuid, ($3::date - 1), 99)", [ws, w.to, w.from]);
      await q("INSERT INTO facts (workspace_id, kind, value, ai_purpose) VALUES ($1::uuid, 'org', '\"Example Books\"'::jsonb, 'chat_extract'), ($1::uuid, 'title', '\"Owner\"'::jsonb, 'chat_extract'), ($1::uuid, 'email', '\"x@example.test\"'::jsonb, NULL)", [ws]);
    });
    await asRole(pool, "ap_app", other, (q) => q("INSERT INTO ai_usage (workspace_id, day, tokens) VALUES ($1::uuid, $2::date, 5000)", [other, w.to]));
    const r = await loadAiUsage(client, ws, w);
    assert.deepEqual(r.days, [
      { day: w.from, tokens: 300 },
      { day: w.to, tokens: 1200 },
    ], "the day before the window is left out");
    assert.deepEqual(r.facts, [{ purpose: "chat_extract", count: 2 }], "rule-read facts have no purpose");
    assert.deepEqual(r.drafts, { total: 0, simulated: 0 });
  } finally {
    await pool.end();
  }
});

test("export search: by name, case-insensitive, wildcards matched as text, erased people left out, this workspace only", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = txClient(pool);
    const ws = await newWorkspace(pool, "admin-export");
    const other = await newWorkspace(pool, "admin-export-other");
    const tag = randomUUID().slice(0, 6);
    await asRole(pool, "ap_app", ws, (q) =>
      q("INSERT INTO people (workspace_id, display_name, status) VALUES ($1::uuid, $2, 'active'), ($1::uuid, $3, 'withdrawn'), ($1::uuid, '[erased]', 'erased'), ($1::uuid, $4, 'active')", [
        ws,
        `Asha ${tag}`,
        `ASHA Withdrawn ${tag}`,
        `Ravi 100% ${tag}`,
      ]),
    );
    await asRole(pool, "ap_app", other, (q) => q("INSERT INTO people (workspace_id, display_name) VALUES ($1::uuid, $2)", [other, `Asha Other ${tag}`]));
    const found = await findPeopleForExport(client, ws, "asha");
    assert.deepEqual(found.map((p) => [p.name, p.status]), [
      [`Asha ${tag}`, "active"],
      [`ASHA Withdrawn ${tag}`, "withdrawn"],
    ]);
    assert.equal((await findPeopleForExport(client, ws, "erased")).length, 0);
    assert.equal((await findPeopleForExport(client, ws, "%")).length, 1, "only the name with a % in it");
    assert.equal((await findPeopleForExport(client, ws, "_")).length, 0);
  } finally {
    await pool.end();
  }
});
