import { test } from "node:test";
import assert from "node:assert/strict";
import { createLogger, maskUrl, mask } from "../../src/platform/log/index.ts";

function capture() {
  const lines: string[] = [];
  return { lines, log: createLogger((l) => lines.push(l), "req-1", () => "2026-01-01T00:00:00.000Z") };
}

test("emits one JSON line with level, time and request id", () => {
  const { lines, log } = capture();
  log.log("info", "hello", { route: "/x" });
  assert.deepEqual(JSON.parse(lines[0]), { time: "2026-01-01T00:00:00.000Z", level: "info", request_id: "req-1", msg: "hello", route: "/x" });
});

test("child logger carries its own request id", () => {
  const { lines, log } = capture();
  log.child("req-2").log("warn", "x");
  assert.equal(JSON.parse(lines[0]).request_id, "req-2");
});

test("secret and personal fields are masked, including nested", () => {
  const { lines, log } = capture();
  log.log("info", "m", { email: "a@example.com", phone: "+91 99999 00001", api_key: "abc", nested: { password: "p", ok: 1 }, list: [{ token: "t" }] });
  const o = JSON.parse(lines[0]);
  assert.equal(o.email, "[masked]");
  assert.equal(o.phone, "[masked]");
  assert.equal(o.api_key, "[masked]");
  assert.deepEqual(o.nested, { password: "[masked]", ok: 1 });
  assert.deepEqual(o.list, [{ token: "[masked]" }]);
  assert.ok(!lines[0].includes("a@example.com"));
});

test("query strings are masked in URLs and messages", () => {
  assert.equal(maskUrl("https://x.test/r/abc?token=secret&a=1"), "https://x.test/r/abc?[masked]");
  assert.equal(mask({ url: "/p?email=a@example.com" }) instanceof Object, true);
  const { lines, log } = capture();
  log.log("info", "GET /receipt?t=zzz", { url: "/w?t=zzz" });
  assert.ok(!lines[0].includes("zzz"));
});

test("caller fields cannot override reserved fields", () => {
  const { lines, log } = capture();
  log.log("info", "m", { request_id: "evil", level: "debug", msg: "x" });
  const o = JSON.parse(lines[0]);
  assert.equal(o.request_id, log.requestId);
  assert.equal(o.level, "info");
  assert.equal(o.msg, "m");
});

test("key identifiers pass but secret keys stay masked", () => {
  const { lines, log } = capture();
  log.log("info", "m", { idempotency_key: "i1", key_id: "k1", api_key: "s" });
  const o = JSON.parse(lines[0]);
  assert.equal(o.idempotency_key, "i1");
  assert.equal(o.key_id, "k1");
  assert.equal(o.api_key, "[masked]");
});
