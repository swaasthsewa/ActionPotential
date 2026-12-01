// Postgres tests for task 26.2 and the data side of task 27: the MCP_Server tools through the real adapters (mcp/pg-adapters.ts),
// with a real MCP_Key, forced RLS as ap_app and two workspaces. AC-R19.1 to AC-R19.8, AC-R20.2, AC-R20.3.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations 0001 to 0018 applied, a role that may SET ROLE ap_app). Needs `pg`.
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
// UNVERIFIED: not yet seen passing against Postgres; the lead runs it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createMcpKey } from "../../src/modules/mcp-key/index.ts";
import { createPgMcpKeyStore } from "../../src/modules/mcp-key/pg-store.ts";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { createLedger } from "../../src/modules/consent/ledger/index.ts";
import { createReceiptSigner } from "../../src/modules/consent/receipt/index.ts";
import { createBasisRecorder } from "../../src/modules/consent/gate/basis.ts";
import { APP_CLICK_REFUSAL, BAD_KEY_MESSAGE, createMcpServer, type McpResult } from "../../mcp/server.ts";
import { createPgMcpDeps } from "../../mcp/pg-adapters.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const MASTER = "test-master-key-for-mcp-adapters-0001";

const poolClient = (pool: Pool): TxClient => ({ query: (sql, params) => pool.query(sql, params), scoped: createPgTx(pool as unknown as PgPool).client.scoped });

interface Seeded {
  ws: string;
  key: string;
  eventName: string;
  hot: string;
  noBasis: string;
  withdrawn: string;
}

/** A workspace with an MCP_Key, one Event, and three people met there: one with a follow-up receipt, one with none, one withdrawn. */
async function seed(pool: Pool, label: string): Promise<Seeded> {
  const ws = await newWorkspace(pool, `mcp-${label}`);
  const made = await createMcpKey(createPgMcpKeyStore(poolClient(pool)), { workspaceId: ws, role: "owner", userId: "owner-1" });
  assert.ok(made.ok);
  const eventName = `Test Expo ${label} ${ws.slice(0, 8)}`;
  const event = randomUUID();
  const ids = { hot: randomUUID(), noBasis: randomUUID(), withdrawn: randomUUID() };
  await asRole(pool, "ap_app", ws, async (q) => {
    await q("INSERT INTO events (id, workspace_id, name, kind) VALUES ($1::uuid, $2::uuid, $3, 'trade_show')", [event, ws, eventName]);
    for (const [name, id, status, tag] of [["Asha Hot", ids.hot, "active", "hot"], ["Ravi Nobasis", ids.noBasis, "active", "warm"], ["Meera Gone", ids.withdrawn, "withdrawn", "hot"]] as const) {
      await q("INSERT INTO people (id, workspace_id, display_name, status) VALUES ($1::uuid, $2::uuid, $3, $4)", [id, ws, `${name} ${label}`, status]);
      await q("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [ws, id, `${id}@example.test`]);
      await q(
        "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_at, tag, agreement, status, person_id) VALUES ($1::uuid, $2::uuid, $3, now(), $4, 'card_given', 'done', $5::uuid)",
        [ws, event, `mcp-${id.slice(0, 20)}`, tag, id],
      );
    }
  });
  const tx = createPgTx(pool as unknown as PgPool);
  const store = createPgConsentStore(tx.client);
  const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys: createKeyService(MASTER), signingKeyId: "k1" }), ledger: createLedger({ store }), store });
  await recorder.recordSelfQr(
    { personId: ids.hot, noticeVersion: "v1", personal: { email: `${ids.hot}@example.test` }, ticks: [{ purpose: "follow_up", channel: "email" }], evidenceRef: `event:${event};form:${randomUUID()}` },
    { workspaceId: ws, clockOffsetDays: 0 },
  );
  return { ws, key: made.ok ? made.key : "", eventName, ...ids };
}

const data = (r: McpResult): Record<string, unknown> => {
  assert.ok(r.ok, JSON.stringify(r));
  return r.ok ? r.data : {};
};

test("the tools run through the real adapters inside the key's workspace only", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const a = await seed(pool, "a");
    const b = await seed(pool, "b");
    const server = createMcpServer(createPgMcpDeps({ lookup: pool, pool: pool as unknown as PgPool, masterKey: MASTER, appBaseUrl: "http://localhost:3000", sandboxMode: false }));

    // search_people: the Event finds its people; the withdrawn one is status only; nothing from workspace b (AC-R19.5, AC-R19.4).
    const hits = data(await server.call(a.key, "search_people", { query: a.eventName })).hits as Record<string, unknown>[];
    assert.equal(hits.length, 3);
    const active = hits.filter((h) => h.status === "active");
    assert.deepEqual(active.map((h) => h.personId).sort(), [a.hot, a.noBasis].sort());
    assert.deepEqual(active.find((h) => h.personId === a.hot)?.tags, ["hot"]);
    assert.deepEqual(hits.filter((h) => h.status === "withdrawn"), [{ status: "withdrawn" }]);
    assert.deepEqual(data(await server.call(b.key, "search_people", { query: a.eventName })).hits, []);

    // get_timeline and explain_consent cannot read another workspace's person.
    for (const tool of ["get_timeline", "explain_consent"]) {
      const r = await server.call(b.key, tool, { personId: a.hot });
      assert.deepEqual(r, { ok: false, kind: "bad_request", message: "No person with that id in this workspace." });
    }
    assert.deepEqual(data(await server.call(a.key, "get_timeline", { personId: a.withdrawn })), { status: "withdrawn" });

    // explain_consent describes the receipt and changes nothing (AC-R19.6).
    const count = (sql: string) => asRole(pool, "ap_app", a.ws, async (q) => Number((await q(sql, [a.ws])).rows[0].n));
    const before = [await count("SELECT count(*) AS n FROM consent_receipts WHERE workspace_id = $1::uuid"), await count("SELECT count(*) AS n FROM consent_events WHERE workspace_id = $1::uuid")];
    const explained = data(await server.call(a.key, "explain_consent", { personId: a.hot }));
    assert.equal((explained.receipts as unknown[]).length, 1);
    assert.match(String(explained.explanation), /follow-up messages by email/);
    assert.match(String(data(await server.call(a.key, "explain_consent", { personId: a.noBasis })).explanation), /no consent record/);
    assert.deepEqual([await count("SELECT count(*) AS n FROM consent_receipts WHERE workspace_id = $1::uuid"), await count("SELECT count(*) AS n FROM consent_events WHERE workspace_id = $1::uuid")], before);

    // draft_follow_up goes through the Consent_Gate: waiting with a Basis, blocked with the reason without one (AC-R19.7, AC-R20.2).
    const waiting = data(await server.call(a.key, "draft_follow_up", { personId: a.hot, channel: "email", subject: "Following up", body: "Thank you for visiting our stand." })).draft as Record<string, unknown>;
    assert.equal(waiting.status, "waiting");
    assert.match(String(waiting.body), /\/c\/r\//, "the footer carries a receipt link");
    // A person with no receipt at all: blocked with the gate's reason, and nothing stored (no receipt link to put in a footer).
    const blocked = data(await server.call(a.key, "draft_follow_up", { personId: a.noBasis, channel: "email", body: "Hello" })).draft as Record<string, unknown>;
    assert.equal(blocked.status, "blocked");
    assert.equal(blocked.id, "");
    assert.match(String(blocked.blockedReason), /no consent receipt for this purpose\. No draft was saved/);
    assert.equal(await count("SELECT count(*) AS n FROM drafts WHERE workspace_id = $1::uuid AND status = 'waiting'"), 1);
    assert.equal(await count("SELECT count(*) AS n FROM drafts WHERE workspace_id = $1::uuid"), 1);
    assert.equal(await asRole(pool, "ap_app", b.ws, async (q) => Number((await q("SELECT count(*) AS n FROM drafts WHERE workspace_id = $1::uuid", [b.ws])).rows[0].n)), 0);

    // today counts the waiting draft; verify_ledger checks the stored chain (AC-R20.3); the other tools answer.
    assert.equal(data(await server.call(a.key, "today")).draftsWaiting, 1);
    assert.equal(data(await server.call(a.key, "verify_ledger")).ok, true);
    assert.deepEqual(data(await server.call(a.key, "revival_candidates")).candidates, []);
    assert.deepEqual(await server.call(a.key, "import_status"), { ok: false, kind: "bad_request", message: "No import found." });

    // Writes beyond drafting are refused, and a replaced key stops working (AC-R19.8, AC-R19.3).
    assert.deepEqual(await server.call(a.key, "approve_draft", { draftId: waiting.id }), { ok: false, kind: "refused", message: APP_CLICK_REFUSAL });
    assert.equal(await count("SELECT count(*) AS n FROM drafts WHERE workspace_id = $1::uuid AND status = 'approved'"), 0);
    const newer = await createMcpKey(createPgMcpKeyStore(poolClient(pool)), { workspaceId: a.ws, role: "owner", userId: "owner-1" });
    assert.ok(newer.ok);
    assert.deepEqual(await server.call(a.key, "today"), { ok: false, kind: "auth", message: BAD_KEY_MESSAGE });
  } finally {
    await pool.end();
  }
});
