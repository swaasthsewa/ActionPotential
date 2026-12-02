// Postgres FactStore and ReviewQueue against a recording fake client (no database). AC-R31.5, AC-R31.6, AC-R25.1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgFactStore, createPgReviewQueue } from "../../src/modules/extract/pipeline/pg-store.ts";
import type { ReviewItem, StoredFact } from "../../src/modules/extract/pipeline/index.ts";
import { createPgTx } from "../../src/platform/tenancy/pg-tx.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const WS2 = "22222222-2222-4222-8222-222222222222";
type Call = { sql: string; params: unknown[] };

function fake(reply: (sql: string, params: unknown[]) => unknown = () => ({ rows: [], rowCount: 0 })) {
  const log: Call[] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      log.push({ sql, params });
      return reply(sql, params);
    },
  };
  return { client, log };
}
const body = (log: Call[]): Call[] => log.filter((c) => !/^(BEGIN|COMMIT|ROLLBACK)$/.test(c.sql) && !c.sql.includes("set_config"));

const FACT_ID = "0123456789abcdef0123456789abcdef";
const fact: StoredFact = { id: FACT_ID, workspaceId: WS, importId: "imp1", kind: "email", value: "asha@example.com", quote: "asha@example.com", sourceId: "s1", confidence: "medium", simulated: false };
const item: ReviewItem = { id: "fedcba9876543210fedcba9876543210", workspaceId: WS, importId: "imp1", reason: "low_confidence", detail: "Check it", sourceId: "s2", factId: FACT_ID };

test("save upserts by id inside the workspace, limits the conflict update to that workspace, and binds every value", async () => {
  const { client, log } = fake();
  await createPgFactStore(client).save([fact, { ...fact, id: "f".repeat(32), confidence: "low" }]);
  const writes = body(log);
  assert.equal(writes.length, 2);
  assert.match(writes[0].sql, /^INSERT INTO facts \(id, workspace_id, import_ref, kind, value, quote, source_ref, confidence_label, simulated, ai_purpose, ai_model\)/);
  assert.match(writes[0].sql, /ON CONFLICT \(id\) DO UPDATE SET[\s\S]*WHERE facts\.workspace_id = EXCLUDED\.workspace_id AND facts\.status = 'proposed'/);
  // A fact read by a fixed rule has no AI purpose or model (CR1-R35.3).
  assert.deepEqual(writes[0].params, [FACT_ID, WS, "imp1", "email", JSON.stringify("asha@example.com"), "asha@example.com", "s1", "medium", false, null, null]);
  assert.ok(log.some((c) => c.sql.includes("set_config") && c.params[0] === WS));
  assert.deepEqual(log.map((c) => c.sql).filter((s) => s === "COMMIT" || s === "ROLLBACK"), ["COMMIT"]);
  for (const c of writes) assert.ok(!c.sql.includes("asha@example.com"));
});

test("an empty save touches nothing, and a batch across two workspaces is refused before any statement", async () => {
  const { client, log } = fake();
  await createPgFactStore(client).save([]);
  await createPgReviewQueue(client).add([]);
  assert.equal(log.length, 0);
  await assert.rejects(createPgFactStore(client).save([fact, { ...fact, workspaceId: WS2 }]), /two workspaces/);
  await assert.rejects(createPgReviewQueue(client).add([item, { ...item, workspaceId: WS2 }]), /two workspaces/);
  assert.equal(log.length, 0);
});

test("accepted excludes low confidence in SQL and maps rows back, restoring the 32 character id", async () => {
  const { client, log } = fake(() => ({
    rows: [{ id: "01234567-89ab-cdef-0123-456789abcdef", workspace_id: WS, import_ref: "imp1", kind: "email", value: "asha@example.com", quote: "asha@example.com", source_ref: "s1", confidence_label: "medium" }],
  }));
  const out = await createPgFactStore(client).accepted(WS);
  assert.deepEqual(out, [fact]);
  const sel = body(log)[0];
  assert.match(sel.sql, /WHERE workspace_id = \$1::uuid AND confidence_label IS NOT NULL AND status <> 'rejected' AND \(confidence_label <> 'low' OR status = 'confirmed'\)/);
  assert.match(sel.sql, /value #>> '\{\}' AS value/);
  assert.deepEqual(sel.params, [WS]);
});

test("review queue upserts by id with the fact link, and lists in creation order", async () => {
  const { client, log } = fake(() => ({
    rows: [{ id: "fedcba98-7654-3210-fedc-ba9876543210", workspace_id: WS, import_ref: "imp1", reason: "low_confidence", detail: "Check it", source_ref: "s2", fact_id: "01234567-89ab-cdef-0123-456789abcdef" }],
  }));
  const q = createPgReviewQueue(client);
  await q.add([item, { ...item, id: "a".repeat(32), reason: "flagged_source", factId: null }]);
  const ins = body(log).filter((c) => c.sql.startsWith("INSERT INTO review_items"));
  assert.equal(ins.length, 2);
  assert.match(ins[0].sql, /ON CONFLICT \(id\) DO UPDATE[\s\S]*WHERE review_items\.workspace_id = EXCLUDED\.workspace_id/);
  assert.deepEqual(ins[0].params, [item.id, WS, "imp1", "low_confidence", "Check it", "s2", FACT_ID]);
  assert.equal(ins[1].params[6], null);
  assert.deepEqual(await q.list(WS), [item]);
  assert.match(body(log).at(-1)!.sql, /ORDER BY ord$/);
});

test("saves inside one runner.run share one transaction, and a throw rolls both back", async () => {
  const log: string[] = [];
  const conn = { query: async (sql: string) => (log.push(sql), { rows: [], rowCount: 0 }), release: () => {} };
  const { runner, client } = createPgTx({ connect: async () => conn });
  await assert.rejects(
    runner.run(WS, async () => {
      await createPgFactStore(client).save([fact]);
      await createPgReviewQueue(client).add([item]);
      throw new Error("job failed");
    }),
    /job failed/,
  );
  assert.deepEqual(log.filter((s) => s === "BEGIN" || s === "COMMIT" || s === "ROLLBACK"), ["BEGIN", "ROLLBACK"]);
  assert.equal(log.filter((s) => s.startsWith("INSERT")).length, 2);
});
