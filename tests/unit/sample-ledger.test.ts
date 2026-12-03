// The sample ledger behind `/trust` and the public verifier (CR-01 task 31.2; CR1-R39.5, CR1-R40.2, CR1-P5, original task 44,
// AC-R12.11). Built with the real signer, recorder, ledger, checkpoint writer and exporter, in memory, with the sample key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { verifyExport, verifyLedger } from "../../src/modules/consent/verifier/index.ts";
import { verifyReceipt } from "../../src/modules/consent/receipt/index.ts";
import { SAMPLE_KEY_ID, SAMPLE_WORKSPACE_ID, sampleKeys, samplePublicKeys } from "../../src/modules/consent/sample-key.ts";
import { SAMPLE_HOLDER, sampleLedger } from "../../src/views/sample-ledger.ts";
import { TRUST_ERRORS, TRUST_MAX_BYTES, trustVerifyAction } from "../../src/views/trust.ts";
import { checkText } from "../../scripts/check-copy.ts";
import { build, CTX, PERSON, STAFF } from "./consent-fakes.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const pinned = { trustedPublicKeys: samplePublicKeys() };

test("the sample has 3 receipts, a withdrawal and a signed checkpoint of the head, and verifies against the sample key", async () => {
  const s = await sampleLedger();
  assert.deepEqual(s.events.map((e) => [e.seq, e.kind]), [[1, "granted"], [2, "granted"], [3, "granted"], [4, "withdrawn"]]);
  assert.equal(s.receipts.length, 3);
  assert.deepEqual([s.checkpoint.seq, s.checkpoint.headHash, s.checkpoint.keyId], [4, s.events[3].hash, SAMPLE_KEY_ID]);
  assert.equal(s.export.workspaceId, SAMPLE_WORKSPACE_ID);
  assert.deepEqual(s.export.checkpoints?.map((c) => c.seq), [4]);
  assert.deepEqual(verifyLedger(s.export, pinned), { ok: true, keysTrusted: true });
  assert.equal(s.initial.ok, true);
  const key = sampleKeys().publicKey(SAMPLE_WORKSPACE_ID, SAMPLE_KEY_ID);
  assert.ok(s.receipts.every((r) => verifyReceipt(r, key)), "every receipt's own signature checks out");
  assert.equal(await sampleLedger(), s, "built once per process");
});

test("any edit of the sample breaks it: an event, a receipt, a purpose, the checkpoint, a deletion", async () => {
  const s = await sampleLedger();
  const edits: [string, (c: typeof s.copy) => void, number][] = [
    ["event time", (c) => (c.events[1].at = "2020-01-01T00:00:00.000Z"), 2],
    ["event kind", (c) => (c.events[3].kind = "granted"), 4],
    ["signature", (c) => (c.receipts[0].signature = "00" + c.receipts[0].signature.slice(2)), 1],
    ["purpose", (c) => c.receipts[2].fields && (c.receipts[2].fields.purpose = "marketing_email"), 3],
    ["checkpoint", (c) => c.checkpoints && (c.checkpoints[0].headHash = c.events[2].hash), 4],
    ["deletion", (c) => c.events.splice(0, 1), 1],
  ];
  for (const [name, edit, at] of edits) {
    const c = structuredClone(s.copy);
    edit(c);
    const r = verifyExport(c, pinned);
    assert.deepEqual([r.ok, r.brokenAt], [false, at], `${name}: ${r.reason}`);
  }
  assert.equal(verifyExport(s.copy, pinned).ok, true, "the cached copy was not changed by the edits above");
});

test("the sample is synthetic and its export carries no personal value, only salted hashes (AC-R37.8)", async () => {
  const s = await sampleLedger();
  const text = JSON.stringify(s.copy);
  for (const value of [SAMPLE_HOLDER.name, SAMPLE_HOLDER.email, SAMPLE_HOLDER.phone]) assert.equal(text.includes(value), false, value);
  assert.match(SAMPLE_HOLDER.email, /@example\.com$/);
  assert.match(SAMPLE_HOLDER.phone, /^\+91999990\d{4}$/);
  assert.equal(s.passport.businessName, "Kaveri Industrial Supplies");
  assert.deepEqual(s.passport.holder, { name: SAMPLE_HOLDER.name, email: SAMPLE_HOLDER.email, phone: SAMPLE_HOLDER.phone });
  assert.deepEqual(s.passport.items.map((i) => [i.purpose, i.state]), [["follow_up", "active"], ["event_updates", "withdrawn"]]);
  assert.deepEqual(s.passport.events.map((e) => e.seq), [1, 2, 4], "the holder's own events, not seq 3");
});

/** Value imports of a module and everything it imports, so a database client can never sneak into `/trust` (CR1-P5). */
function importGraph(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  const src = readFileSync(file, "utf8");
  for (const m of src.matchAll(/^\s*import\s+(?!type\b)[^'";]*?from\s*["']([^"']+)["']/gm)) {
    if (!m[1].startsWith(".")) {
      seen.add(m[1]);
      continue;
    }
    const next = resolve(dirname(file), m[1]);
    if (/\.(ts|tsx)$/.test(next)) importGraph(next, seen);
  }
  return seen;
}

test("/trust and /api/trust/verify reach no database, store or session code (CR1-P5)", () => {
  const banned = [/web-data\.ts$/, /auth-server\.ts$/, /-store\.ts$/, /pg-store\.ts$/, /pg-client\.ts$/, /^pg$/, /tenancy\/pg-tx\.ts$/];
  for (const entry of ["app/trust/page.tsx", "app/api/trust/verify/route.ts"]) {
    const graph = [...importGraph(join(ROOT, entry))];
    const hit = graph.filter((g) => banned.some((b) => b.test(g)));
    assert.deepEqual(hit, [], entry);
  }
});

test("/verify is no longer the public redirect: it is the signed-in page of CR-02 W2-I2 (decision D2; CR2-R29.3)", () => {
  // The public verifier stays on /trust#verify; /verify is a page that reads the session first (tests/unit/verify-routes.test.ts).
  assert.throws(() => readFileSync(join(ROOT, "app/verify/route.ts"), "utf8"), /ENOENT/);
  assert.match(readFileSync(join(ROOT, "app/verify/page.tsx"), "utf8"), /sessionOrRedirect\(\)/);
});

test("the public verifier passes only sample-signed copies, explains other keys, and refuses bad input with a reason", async () => {
  const s = await sampleLedger();
  const ok = trustVerifyAction(JSON.stringify(s.copy));
  assert.deepEqual(ok, { status: 200, body: { ok: true, brokenAt: null, reason: "Every link, signature and checkpoint checks out against the published sample key." } });
  assert.equal(trustVerifyAction(JSON.stringify(s.export)).body.ok, true, "the plain export too");

  const tampered = structuredClone(s.copy);
  tampered.events.splice(2, 1);
  assert.deepEqual(trustVerifyAction(JSON.stringify(tampered)).body, { ok: false, brokenAt: 3, reason: verifyExport(tampered, pinned).reason, kind: "order" });

  // A workspace's own export is consistent but not signed with the sample key: never a pass, never called tampered.
  const b = build();
  for (let i = 0; i < 2; i++) await b.recorder.recordCardGiven({ personId: PERSON, channel: "email", noticeVersion: "v1", personal: { name: `n${i}` }, capturedBy: STAFF }, CTX);
  const theirs = trustVerifyAction(JSON.stringify(await b.exporter.export(CTX)));
  assert.equal(theirs.status, 200);
  assert.deepEqual([theirs.body.ok, theirs.body.brokenAt, theirs.body.kind], [false, 1, "key_missing"]);
  assert.match(theirs.body.reason, /^Seq 1 is signed with a key other than the sample key, so this public page cannot vouch for it\./);
  // The same copy re-signed inside by someone else: their own keys pass internally, the pinned sample key still refuses.
  const forged = await b.exporter.export(CTX);
  forged.publicKeys = { [SAMPLE_KEY_ID]: samplePublicKeys()[SAMPLE_KEY_ID] };
  forged.receipts = forged.receipts.map((r) => ({ ...r, keyId: SAMPLE_KEY_ID }));
  assert.equal(trustVerifyAction(JSON.stringify(forged)).body.ok, false, "a receipt that claims the sample key fails its signature");

  assert.deepEqual(trustVerifyAction("{not json"), { status: 400, body: { ok: false, brokenAt: null, reason: TRUST_ERRORS.not_json } });
  assert.equal(trustVerifyAction("{}").body.ok, false);
  assert.equal(trustVerifyAction("null").body.ok, false);
  assert.equal(trustVerifyAction(" ".repeat(TRUST_MAX_BYTES + 1)).status, 413);
  assert.deepEqual(checkText("src/views/trust.ts", [...Object.values(TRUST_ERRORS), ok.body.reason, theirs.body.reason].join("\n")), []);
});

test("the verify route checks same-site, JSON and Content-Length before reading, and answers in JSON", async () => {
  const { POST } = await import("../../app/api/trust/verify/route.ts");
  const s = await sampleLedger();
  const body = JSON.stringify(s.copy);
  const req = (headers: Record<string, string>, b = body) => new Request("http://ap.test/api/trust/verify", { method: "POST", headers: { host: "ap.test", ...headers }, body: b });
  const good = await POST(req({ "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) }));
  assert.equal(good.status, 200);
  assert.equal((await good.json()).ok, true);
  assert.equal((await POST(req({ origin: "https://evil.example.com", "content-type": "application/json", "content-length": "2" }, "{}"))).status, 403);
  assert.equal((await POST(req({ "content-type": "text/plain", "content-length": "2" }, "{}"))).status, 415);
  const big = await POST(req({ "content-type": "application/json", "content-length": String(TRUST_MAX_BYTES + 1) }, "{}"));
  assert.equal(big.status, 413);
  assert.equal((await big.json()).reason, TRUST_ERRORS.too_big);
  assert.equal((await POST(req({ "content-type": "application/json", "content-length": "abc" }, "{}"))).status, 400);
  assert.equal(good.headers.get("cache-control"), "no-store");
});
