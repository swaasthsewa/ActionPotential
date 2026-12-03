// Postgres: a WhatsApp import stores IST-correct UTC instants (W1-G1, CR2-R14.1), and the number added for a saved-name chat
// becomes a phone Fact with an audit row and runs the import's steps again, which record the basis (W1-G2, CR2-R14.2).
// SKIPPED unless AP_TEST_DATABASE_URL is set (every migration applied, a role that may SET ROLE ap_app).
// Synthetic names and the reserved +91 99999 0xxxx range.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgImportWriteStore } from "../../src/modules/imports/pg-store.ts";
import { answerWhatsapp, startImport } from "../../src/modules/imports/index.ts";
import { addCounterpartPhone } from "../../src/modules/imports/conversation-store.ts";
import { MANUAL_CONTACT_QUOTE, SKIP_REASONS } from "../../src/modules/imports/conversation.ts";
import { createPipeline } from "../../src/modules/extract/pipeline/index.ts";
import { createGateway } from "../../src/platform/ai-gateway/index.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { loadAllPurposes } from "../../src/live-gateway.ts";
import { buildJobDeps } from "../../src/job-deps.ts";
import { asRole, newWorkspace, openPool, skip } from "./pg-helpers.ts";

const MASTER_KEY = "test-master-key-not-a-secret-000000";
/** The one row a query must return. */
function one<T>(rows: T[]): T {
  assert.equal(rows.length, 1);
  const r = rows[0];
  if (r === undefined) throw new Error("no row");
  return r;
}

const CHAT = [
  "24/03/2024, 23:50 - Asha: Namaste, we need 20 chairs for Sunrise School",
  "25/03/2024, 00:15 - Ravi: Rs 40,000 for 20 chairs. I will send the revised quote by Friday",
  "25/03/2024, 09:30 - Asha: Okay, waiting",
].join("\n");

test("a saved-name chat: IST times stored as UTC, the number asked, added with an audit row, and the basis recorded", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client: TxClient = createPgTx(pool as unknown as PgPool).client;
    const store = createPgImportWriteStore(client);
    const gateway = createGateway({
      text: new SimulatorText(),
      purposes: await loadAllPurposes("prompts"),
      budget: { reserve: async () => true, adjust: async () => {} },
      dailyTokenBudget: 1e12,
      record: async () => {},
      clockMs: () => performance.now(),
    });
    const pipeline = createPipeline(buildJobDeps({ client, storage: () => undefined, gateway, masterKey: MASTER_KEY }).pipeline);
    const ws = await newWorkspace(pool, "pg-import-contact");
    const q = <T>(fn: (q: Parameters<Parameters<typeof asRole>[3]>[0]) => Promise<T>) => asRole(pool, "ap_app", ws, fn);
    const member = String((await q((x) => x("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws]))).rows[0]?.id);
    const ctx = { workspaceId: ws, clockOffsetDays: 0 };

    const s = await startImport(store, ws, member, "whatsapp", new TextEncoder().encode(CHAT));
    assert.ok(s.ok);
    const id = s.ok ? s.id : "";
    assert.equal((await store.get(ws, id))?.timeZone, "Asia/Kolkata", "the workspaces.timezone default");
    assert.deepEqual(await answerWhatsapp(store, ws, id, member, { me: "Ravi" }), { ok: true, status: "processing" });

    // W1-G1: 23:50 IST on 24 March is 18:20 UTC; the text keeps the local time.
    const items = (await q((x) => x("SELECT occurred_at, text FROM source_items WHERE workspace_id = $1::uuid AND import_id = $2::uuid AND kind = 'chat_window'", [ws, id]))).rows;
    assert.equal((items[0]!.occurred_at as Date).toISOString(), "2024-03-24T18:20:00.000Z");
    assert.match(String(items[0]!.text), /^\[2024-03-24 23:50\] Asha: /);

    // Before the pipeline has run, the number is not asked yet.
    assert.equal(await addCounterpartPhone(client, ws, id, member, "+919999901234"), "not_needed");
    await pipeline.extract(id, ctx);
    await pipeline.resolve(ctx);
    await pipeline.finishImport(id, ctx);
    const interactions = (await q((x) => x("SELECT i.occurred_at FROM interactions i JOIN source_items s ON s.id = i.source_item_id WHERE i.workspace_id = $1::uuid AND s.import_id = $2::uuid ORDER BY i.occurred_at", [ws, id]))).rows;
    assert.deepEqual(interactions.map((r) => (r.occurred_at as Date).toISOString()), ["2024-03-24T18:20:00.000Z", "2024-03-24T18:45:00.000Z", "2024-03-25T04:00:00.000Z"]);
    const done = one((await q((x) => x("SELECT status, counts FROM imports WHERE id = $1::uuid", [id]))).rows);
    assert.equal(done.status, "done");
    assert.deepEqual((done.counts as { basis: { skipped: unknown } }).basis.skipped, { [SKIP_REASONS.noPhone]: 1 });

    // W1-G2: the number is added once, with a masked audit row, and the steps are queued again.
    assert.equal(await addCounterpartPhone(client, ws, id, member, "+919999901234"), "added");
    assert.equal(await addCounterpartPhone(client, ws, id, member, "+919999905678"), "not_needed", "a second submit changes nothing");
    assert.equal(await addCounterpartPhone(client, ws, "00000000-0000-4000-8000-00000000abcd", member, "+919999901234"), "not_found");
    const fact = (await q((x) => x("SELECT kind, value #>> '{}' AS value, quote, confidence_label, status, import_ref FROM facts WHERE workspace_id = $1::uuid AND import_ref = $2 AND kind = 'phone'", [ws, id]))).rows;
    assert.deepEqual(fact, [{ kind: "phone", value: "+919999901234", quote: MANUAL_CONTACT_QUOTE, confidence_label: "high", status: "confirmed", import_ref: id }]);
    const audit = (await q((x) => x("SELECT actor, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'import.contact_added' AND entity_id = $2", [ws, id]))).rows;
    assert.equal(audit.length, 1);
    assert.equal(String(audit[0]!.actor), member);
    assert.equal((audit[0]!.after as { value: string }).value, "[masked]");
    assert.doesNotMatch(JSON.stringify(audit[0]!.after), /99999/);
    const jobs = (await q((x) => x("SELECT queue, payload, idempotency_key FROM jobs WHERE workspace_id = $1::uuid AND idempotency_key LIKE $2", [ws, `%${id}:contact`]))).rows;
    assert.deepEqual(jobs.map((j) => [j.queue, j.idempotency_key, (j.payload as { round?: string }).round]), [["pipeline_resolve", `pipeline_resolve:${id}:contact`, "contact"]]);
    const pending = one((await q((x) => x("SELECT counts FROM imports WHERE id = $1::uuid", [id]))).rows).counts as Record<string, unknown>;
    assert.deepEqual(pending.contact, { kind: "phone", added: true });

    // The round: resolve, then the basis step.
    await pipeline.resolve(ctx);
    await pipeline.finishImport(id, ctx);
    const reached = (await q((x) => x("SELECT i.value_normalised, p.display_name FROM identities i JOIN people p ON p.id = i.person_id WHERE i.workspace_id = $1::uuid AND i.kind = 'phone'", [ws]))).rows;
    assert.deepEqual(reached, [{ value_normalised: "+919999901234", display_name: "Asha" }]);
    const receipts = (await q((x) => x("SELECT channel, method, evidence_ref FROM consent_receipts WHERE workspace_id = $1::uuid", [ws]))).rows;
    assert.deepEqual(receipts, [{ channel: "whatsapp", method: "import_existing_conversation", evidence_ref: `import:${id}` }]);
    const after = one((await q((x) => x("SELECT counts FROM imports WHERE id = $1::uuid", [id]))).rows).counts as { basis: { recorded: number }; contact: Record<string, unknown> };
    assert.equal(after.basis.recorded, 1);
    assert.deepEqual(after.contact, { kind: "phone", added: true, ran: true });
  } finally {
    await pool.end();
  }
});
