// Postgres test for single mail files and windows-1252 mail (task 6.1): CR1-R6.1, CR1-R6.2, AC-R6.1, AC-R29.3.
// A windows-1252 .eml goes through startImport and the address answer on the Postgres import store: its text is kept with the
// "é" intact while the question is open, and it becomes one mail_thread Source_Item with a pipeline_extract job.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgImportWriteStore } from "../../src/modules/imports/pg-store.ts";
import { answerMailbox, questionView, startImport } from "../../src/modules/imports/index.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
/** One byte per character, as a windows-1252 mail app writes them. */
const bytes1252 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

test("a windows-1252 .eml imports as one mail thread with its \u00e9 intact", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = (await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws]))).rows[0].id as string;
    const store = createPgImportWriteStore(poolClient(pool));
    const eml = [
      "From: Ren\u00e9e Sample <renee@example.com>",
      "To: Asha Test <asha@example.com>",
      "Subject: Caf\u00e9 chairs for the fair",
      "Date: Tue, 26 Mar 2024 10:00:00 +0000",
      `Message-ID: <${ws}@example.com>`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=windows-1252",
      "",
      "Hello Asha, the caf\u00e9 needs 20 chairs. Can you send a price?",
      "",
    ].join("\r\n");
    const s = await startImport(store, ws, member, "mbox", bytes1252(eml));
    assert.ok(s.ok && !s.duplicate, JSON.stringify(s));
    const id = s.ok ? s.id : "";

    const row = await store.get(ws, id);
    assert.ok(row && row.pendingText !== null);
    assert.ok(row.pendingText.includes("Caf\u00e9 chairs"), "the stored text keeps the windows-1252 character");
    assert.ok(!row.pendingText.includes("\uFFFD"));
    const q = questionView(row);
    assert.ok(q?.source === "mbox" && q.kept === 1);

    assert.deepEqual(await answerMailbox(store, ws, id, member, ["asha@example.com"]), { ok: true, status: "processing" });
    const rows = await asRole(pool, "ap_app", ws, async (q) => ({
      items: (await q("SELECT kind, author_label, text FROM source_items WHERE import_id = $1::uuid ORDER BY created_at", [id])).rows,
      jobs: (await q("SELECT queue FROM jobs WHERE workspace_id = $1::uuid", [ws])).rows.map((j) => j.queue),
      imp: (await q("SELECT status, counts FROM imports WHERE id = $1::uuid", [id])).rows[0],
    }));
    assert.deepEqual(rows.items.map((r) => [r.kind, r.author_label]), [["mail_thread", "renee@example.com"]]);
    const text = String(rows.items[0].text);
    assert.match(text, /^From: Ren\u00e9e Sample <renee@example\.com>$/m);
    assert.match(text, /^Subject: Caf\u00e9 chairs for the fair$/m);
    assert.match(text, /the caf\u00e9 needs 20 chairs/);
    assert.deepEqual(rows.jobs, ["pipeline_extract"]);
    assert.equal(rows.imp.status, "processing");
    assert.equal((rows.imp.counts as { kept: number; threads: number }).kept, 1);
    assert.equal((rows.imp.counts as { kept: number; threads: number }).threads, 1);
  } finally {
    await pool.end();
  }
});
