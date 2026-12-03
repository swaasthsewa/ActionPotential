// Tasks 15.2, 15.3: SQL shape of the public consent adapters, against a recording fake client.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgPersonWriter, createPgPublicResolver, issueReceiptToken, receiptById } from "../../src/views/public-store.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const VIA_FORM = { via: "visitor_form" as const, ctx: { workspaceId: WS, clockOffsetDays: 0 } };

function recorder(rowsFor: (sql: string) => Record<string, unknown>[] = () => []) {
  const calls: { sql: string; params: unknown[] }[] = [];
  return { calls, client: { query: async (sql: string, params: unknown[] = []) => (calls.push({ sql, params }), { rows: rowsFor(sql) }) } };
}

test("the resolver calls resolve_public_token with the hash and kind, outside any workspace transaction", async () => {
  const hash = Buffer.alloc(32, 7);
  const r = recorder(() => [{ workspace_id: WS, target_id: "t1" }]);
  assert.deepEqual(await createPgPublicResolver(r.client).resolve("receipt", hash), { workspaceId: WS, targetId: "t1" });
  assert.equal(r.calls.length, 1);
  assert.match(r.calls[0].sql, /resolve_public_token\(\$1::bytea, \$2\)/);
  assert.deepEqual(r.calls[0].params, [hash, "receipt"]);
  assert.equal(await createPgPublicResolver(recorder().client).resolve("visitor_form", hash), null);
});

test("the person writer never reuses a found person: a new one without the held email, a pending match, no status change (CR2-R34.1)", async () => {
  const P1 = "22222222-2222-4222-8222-222222222222";
  const r = recorder((sql) =>
    sql.includes("FROM people p LEFT JOIN organisations")
      ? [{ id: P1, display_name: "Asha", status: "withdrawn", org: null, emails: ["a@example.com"], phones: [] }]
      : sql.includes("RETURNING id")
        ? [{ id: "new1" }]
        : [],
  );
  const id = await createPgPersonWriter(r.client).ensure(WS, { name: "Asha", organisation: null, phone: "+919876543210", email: "a@example.com" }, VIA_FORM);
  assert.equal(id, "new1");
  assert.ok(r.calls.some((c) => c.sql.includes("pg_advisory_xact_lock(hashtextextended") && c.params[0] === `review-identity:${WS}`), "under the review-identity lock");
  assert.ok(r.calls.some((c) => c.sql.startsWith("INSERT INTO people")));
  assert.ok(!r.calls.some((c) => c.sql.includes("UPDATE people")), "nobody's status changes");
  const ids = r.calls.filter((c) => c.sql.includes("INSERT INTO identities"));
  assert.deepEqual(ids.map((c) => c.params[2]), ["phone"], "the held email is not stored again");
  assert.ok(ids.every((c) => c.params[1] === "new1" && c.sql.includes("ON CONFLICT") && c.sql.includes("DO NOTHING")));
  const item = r.calls.find((c) => c.sql.startsWith("INSERT INTO review_items"));
  assert.deepEqual([item?.params[2], item?.params[4]], ["manual", "manual:new1"]);
  const fact = r.calls.find((c) => c.sql.startsWith("INSERT INTO facts"));
  assert.deepEqual(JSON.parse(String(fact?.params[3])), { matchedPersonId: P1, kinds: ["email"], consentMethod: "self_qr", enteredBy: "person:new1", via: "visitor_form" });
});

test("the person writer creates a person when nothing matches", async () => {
  const r = recorder((sql) => (sql.includes("RETURNING id") ? [{ id: "new1" }] : []));
  const id = await createPgPersonWriter(r.client).ensure(WS, { name: "Asha", organisation: "Rao", phone: null, email: "a@example.com" }, VIA_FORM);
  assert.equal(id, "new1");
  assert.equal(r.calls.filter((c) => c.sql.includes("INSERT INTO identities")).length, 1);
  // CR1-R7.1: the organisation is upserted and linked. CR1-R3.2: one audit row, with no personal value in it.
  assert.ok(r.calls.some((c) => c.sql.startsWith("INSERT INTO organisations")));
  assert.equal(r.calls.find((c) => c.sql.startsWith("INSERT INTO people"))?.params[2], "new1");
  const audit = r.calls.filter((c) => c.sql.startsWith("INSERT INTO audit_log"));
  assert.equal(audit.length, 1);
  assert.equal(audit[0].params[3], "person.create_from_visitor_form");
  assert.doesNotMatch(JSON.stringify(audit[0].params), /Asha|Rao|a@example\.com/);
});

test("issueReceiptToken stores a receipt token row and receiptById refuses a non-uuid", async () => {
  const hash = Buffer.alloc(32, 1);
  const r = recorder();
  await issueReceiptToken(r.client, WS, "22222222-2222-4222-8222-222222222222", hash);
  const ins = r.calls.find((c) => c.sql.includes("INSERT INTO public_tokens"))!;
  assert.match(ins.sql, /'receipt'/);
  assert.deepEqual(ins.params, [WS, hash, "22222222-2222-4222-8222-222222222222"]);
  assert.equal(await receiptById(r.client, WS, "not-a-uuid"), null);
});
