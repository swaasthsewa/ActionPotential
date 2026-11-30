import { test } from "node:test";
import assert from "node:assert/strict";
import { importsPageView, importDetailView, importRowView, errorTexts, type ImportRecord } from "../../src/views/imports.ts";
import { createPgImportsReader } from "../../src/views/imports-store.ts";

const rec = (over: Partial<ImportRecord> = {}): ImportRecord => ({
  id: "0190a0a0-0000-7000-8000-000000000001", source: "whatsapp", status: "processing", counts: { total: 40, processed: 12 }, errors: [], createdAt: "2026-03-10T12:00:00Z", ...over,
});

test("status is shown in plain words with a reason, never the raw code", () => {
  for (const status of ["pending", "processing", "done", "failed", "weird"]) {
    const v = importRowView(rec({ status, errors: status === "failed" ? ["The file was empty"] : [] }));
    assert.notEqual(v.statusWord, status);
    assert.ok(v.reason.length > 10);
  }
  assert.equal(importRowView(rec({ status: "failed", errors: ["The file was empty"] })).reason, "The file was empty");
  assert.equal(importRowView(rec({ status: "weird" })).statusWord, "Status unknown");
});

test("progress text and percent come from counts", () => {
  const v = importRowView(rec());
  assert.equal(v.progressText, "12 of 40 items");
  assert.equal(v.percent, 30);
  assert.equal(importRowView(rec({ counts: { total: 40, processed: 12, failed: 2 } })).progressText, "12 of 40 items, 2 failed");
  assert.equal(importRowView(rec({ counts: {} })).percent, null);
  assert.equal(importRowView(rec({ counts: { total: 0, processed: 0 } })).percent, null);
  assert.equal(importRowView(rec({ counts: { total: 4, processed: 9 } })).percent, 100);
});

test("a finished import with errors is partial and says so", () => {
  const ok = importsPageView({ ok: true, records: [rec({ status: "done" })] });
  assert.equal(ok.state, "ready");
  assert.equal(ok.rows[0].statusWord, "Finished");
  const bad = importsPageView({ ok: true, records: [rec({ status: "done", errors: [{ message: "Line 4 was unreadable" }] })] });
  assert.equal(bad.state, "partial");
  assert.equal(bad.rows[0].statusWord, "Finished with problems");
  assert.deepEqual(bad.rows[0].errors, ["Line 4 was unreadable"]);
});

test("empty and error states each offer one action", () => {
  const empty = importsPageView({ ok: true, records: [] });
  assert.equal(empty.state, "empty");
  assert.equal(empty.sentence, "You have not imported anything yet");
  assert.ok(empty.action);
  const err = importsPageView({ ok: false });
  assert.equal(err.state, "error");
  assert.equal(err.action?.href, "/imports");
});

test("sentence counts running and troubled imports", () => {
  const v = importsPageView({ ok: true, records: [rec(), rec({ id: "b", status: "pending" }), rec({ id: "c", status: "failed" })] });
  assert.equal(v.sentence, "2 imports are still running; 1 needs a look");
});

test("errors are trimmed, capped and non-text entries dropped", () => {
  const out = errorTexts(["  a\n b ", 5, null, { message: "m" }, { message: 3 }, "x".repeat(400)]);
  assert.deepEqual(out.slice(0, 2), ["a b", "m"]);
  assert.equal(out[2].length, 303);
  assert.deepEqual(errorTexts("nope" as unknown as unknown[]), []);
});

test("detail view: missing, error and ready", () => {
  assert.equal(importDetailView({ ok: true, record: null }, "x").state, "missing");
  assert.equal(importDetailView({ ok: false }, "x").state, "error");
  const d = importDetailView({ ok: true, record: rec({ status: "done" }) }, "x");
  assert.equal(d.state, "ready");
  assert.equal(d.state === "ready" ? d.sentence : "", "WhatsApp chat: finished");
});

test("reader scopes by workspace, rejects non-UUID ids without a query", async () => {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const client = {
    async query(sql: string, params?: unknown[]) {
      calls.push({ sql, params });
      if (/FROM imports WHERE id/.test(sql)) return { rows: [{ id: params?.[0], source: "mbox", status: "done", counts: { total: 1 }, errors: [], created_at: new Date("2026-03-10T00:00:00Z") }] };
      return { rows: [] };
    },
  };
  const reader = createPgImportsReader(client as never);
  assert.equal(await reader.get("0190a0a0-0000-7000-8000-0000000000aa", "not-a-uuid"), null);
  assert.equal(calls.length, 0);
  const got = await reader.get("0190a0a0-0000-7000-8000-0000000000aa", "0190a0a0-0000-7000-8000-000000000001");
  assert.equal(got?.createdAt, "2026-03-10T00:00:00.000Z");
  assert.ok(calls.some((c) => /workspace_id = \$2::uuid/.test(c.sql)));
});
