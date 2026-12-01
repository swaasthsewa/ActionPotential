import { test } from "node:test";
import assert from "node:assert/strict";
import { maskPersonal, recordAudit } from "../../src/platform/audit/index.ts";

const ctx = { workspaceId: "11111111-1111-4111-8111-111111111111", clockOffsetDays: 0 };
const fixed = () => new Date("2026-12-01T00:00:00.000Z");

test("maskPersonal masks nested personal and secret fields and leaves others", () => {
  const out = maskPersonal({
    stage: "new",
    person: { display_name: "Asha", email: "a@example.com", phones: [{ phone: "99999 01234", kind: "mobile" }] },
    api_token: "t",
    value_normalised: "9999901234",
  // any: Test double for the pg client, whose query type is loose.
  }) as Record<string, any>;
  assert.equal(out.stage, "new");
  assert.equal(out.person.display_name, "[masked]");
  assert.equal(out.person.email, "[masked]");
  assert.equal(out.person.phones[0].phone, "[masked]");
  assert.equal(out.person.phones[0].kind, "mobile");
  assert.equal(out.api_token, "[masked]");
  assert.equal(out.value_normalised, "[masked]");
});

test("maskPersonal does not mutate its input", () => {
  const input = { email: "a@example.com" };
  maskPersonal(input);
  assert.equal(input.email, "a@example.com");
});

test("one change writes one masked row with the workspace clock", async () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const client = { query: async (sql: string, params: unknown[] = []) => void calls.push({ sql, params }) };
  await recordAudit(client, { ...ctx, clockOffsetDays: 2 }, {
    actor: "user:1", action: "person.update", entity: "person", entityId: "p1",
    before: { email: "a@example.com", stage: "new" }, after: { email: "b@example.com", stage: "met" }, requestId: "r1",
  }, fixed);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /^INSERT INTO audit_log/);
  const p = calls[0].params;
  assert.equal(p[0], ctx.workspaceId);
  assert.equal(p[1], "2026-12-03T00:00:00.000Z");
  assert.equal(p[2], "user:1");
  assert.equal(JSON.parse(p[6] as string).email, "[masked]");
  assert.equal(JSON.parse(p[7] as string).stage, "met");
  assert.equal(p[8], "r1");
});

test("a correction is a new INSERT, never an UPDATE", async () => {
  const sqls: string[] = [];
  const client = { query: async (sql: string) => void sqls.push(sql) };
  await recordAudit(client, ctx, { actor: "a", action: "x", entity: "e" }, fixed);
  await recordAudit(client, ctx, { actor: "a", action: "x.correct", entity: "e" }, fixed);
  assert.equal(sqls.length, 2);
  assert.ok(sqls.every((s) => s.startsWith("INSERT INTO audit_log")));
});
