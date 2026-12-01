// Postgres tests for the import write store (tasks 18.3, 19.3): AC-R29.7, AC-R5.5, AC-R32.5.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgImportWriteStore, markImportDone } from "../../src/modules/imports/pg-store.ts";
import { answerWhatsapp, startImport } from "../../src/modules/imports/index.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const CHAT = ["12/03/2024, 10:00 - Asha: Hi, price for 20 chairs?", "13/03/2024, 10:05 - Ravi: Rs 40,000 for 20 chairs"].join("\n");

test("an import is stored once per file, answered once, and enqueues pipeline_extract with its Source_Items", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = (await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws]))).rows[0].id as string;
    const store = createPgImportWriteStore(poolClient(pool));
    const bytes = new TextEncoder().encode(`${CHAT}\n${ws}`);
    const a = await startImport(store, ws, member, "whatsapp", bytes);
    const b = await startImport(store, ws, member, "whatsapp", bytes);
    assert.ok(a.ok && b.ok && a.id === b.id && !a.duplicate && b.duplicate);
    const id = a.ok ? a.id : "";
    assert.equal((await store.get(ws, id))?.pendingText?.startsWith("12/03/2024"), true);

    assert.deepEqual(await answerWhatsapp(store, ws, id, member, { me: "Ravi" }), { ok: true, status: "processing" });
    assert.equal((await answerWhatsapp(store, ws, id, member, { me: "Ravi" })).ok, false);

    const rows = await asRole(pool, "ap_app", ws, async (q) => ({
      items: (await q("SELECT kind, author_label, text FROM source_items WHERE import_id = $1::uuid", [id])).rows,
      jobs: (await q("SELECT queue, payload FROM jobs WHERE workspace_id = $1::uuid", [ws])).rows,
      imp: (await q("SELECT status, counts FROM imports WHERE id = $1::uuid", [id])).rows[0],
      audit: (await q("SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY created_at", [id])).rows.map((r) => r.action),
    }));
    assert.deepEqual(rows.items.map((r) => [r.kind, r.author_label]), [["chat_window", "Asha"]]);
    assert.match(String(rows.items[0].text), /You: Rs 40,000 for 20 chairs/);
    assert.deepEqual(rows.jobs.map((j) => [j.queue, (j.payload as { importId: string }).importId]), [["pipeline_extract", id]]);
    assert.equal(rows.imp.status, "processing");
    assert.deepEqual(rows.audit, ["import.start", "import.answer"]);
    assert.equal((await store.get(ws, id))?.pendingText, null);

    await markImportDone(poolClient(pool), ws, id);
    const done = await asRole(pool, "ap_app", ws, async (q) => (await q("SELECT status, counts FROM imports WHERE id = $1::uuid", [id])).rows[0]);
    assert.equal(done.status, "done");
    assert.equal((done.counts as { processed: number }).processed, 1);

    // Another workspace cannot see the import.
    const other = await newWorkspace(pool);
    assert.equal(await store.get(other, id), null);
  } finally {
    await pool.end();
  }
});
