// CR-02 W3-L3 (CR2-R37.1; CR-D10, OD-G option A): browser uploads go straight to the private bucket's raw/ prefix through a
// presigned PUT that signs the exact size and type and refuses to overwrite; the Web process only issues tickets and checks
// the object with HEAD and a ranged read; the Worker reads with the purpose's size limit; without S3 there are no direct
// uploads, so the multipart path stays. Runs the real S3 adapter against a fake endpoint (tests/unit/s3-fake.ts) that checks
// every signature with its own SigV4 code. No network, no AWS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createS3Storage, MAX_PRESIGN_SECONDS, S3Error } from "../../src/platform/storage/s3.ts";
import { createDirectUploads, directUploadsFor, normaliseType, parseTicketRequest, SNIFF_BYTES, TICKET_BODY_LIMIT, type UploadRule } from "../../src/platform/storage/direct-upload.ts";
import { isRawKeyOf, parseRawKey, rawKey, RAW_PREFIX, uploadOrigin, UPLOAD_PURPOSES } from "../../src/platform/storage/raw-keys.ts";
import { readTicket, typeForUpload, uploadDirect, type BrowserUploadResult } from "../../src/platform/storage/browser-upload.ts";
import { SimulatorStorage } from "../../src/platform/simulators/index.ts";
import { callHandler, isStaged } from "../../src/platform/jobs/index.ts";
import { fakeS3 } from "./s3-fake.ts";

// Built from parts so the secret scan does not flag them; synthetic values only.
const KEY_ID = ["AKIA", "EXAMPLEZL2", "000001"].join("");
const SECRET = ["fake", "Secret", "ForTests", "0123456789abcdef"].join("/");
const WS = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const OTHER_WS = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c";
const BUCKET = "ap-uploads-test";
const REGION = "ap-south-1";
const HOST = `${BUCKET}.s3.${REGION}.amazonaws.com`;

const PHOTO: UploadRule = { purpose: "card_photo", maxBytes: 10 * 1024 * 1024, contentTypes: ["image/jpeg", "image/png"] };
const MBOX: UploadRule = { purpose: "import_mbox", maxBytes: 200 * 1024 * 1024, contentTypes: ["application/mbox", "application/octet-stream", "text/plain"] };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 200 }, (_, i) => i % 256)]);

function setup(opts: { now?: () => Date; session?: string } = {}) {
  let t = new Date("2026-12-03T10:00:00.000Z");
  const now = opts.now ?? (() => t);
  const s3 = fakeS3({ host: HOST, region: REGION, secrets: { [KEY_ID]: SECRET }, now });
  const storage = createS3Storage({ region: REGION, bucket: BUCKET, credentials: { accessKeyId: KEY_ID, secretAccessKey: SECRET, ...(opts.session ? { sessionToken: opts.session } : {}) }, fetch: s3.fetch, now });
  let n = 0;
  const ids = (): string => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const uploads = createDirectUploads(storage, { newId: ids });
  return { s3, storage, uploads, advance: (ms: number) => void (t = new Date(t.getTime() + ms)) };
}

test("raw keys are raw/<workspace>/<purpose>/<id>, and only well-formed keys parse", () => {
  const id = "11111111-2222-4333-8444-555555555555";
  assert.equal(rawKey(WS, "card_photo", id), `raw/${WS}/card_photo/${id}`);
  assert.deepEqual(parseRawKey(`raw/${WS}/voice_note/${id}`), { workspaceId: WS, purpose: "voice_note", uploadId: id });
  for (const bad of [null, 5, "", `${WS}/card_photo/${id}`, `raw/${WS}/card_photo`, `raw/${WS}/other/${id}`, `raw/${WS}/card_photo/${id}/x`, `raw/${WS.toUpperCase()}/card_photo/${id}`, `raw/../card_photo/${id}`, `raw/${WS}/card_photo/${"a".repeat(300)}`]) {
    assert.equal(parseRawKey(bad), null, String(bad));
  }
  assert.ok(isRawKeyOf(`raw/${WS}/card_photo/${id}`, WS, "card_photo"));
  assert.ok(!isRawKeyOf(`raw/${WS}/card_photo/${id}`, OTHER_WS));
  assert.ok(!isRawKeyOf(`raw/${WS}/card_photo/${id}`, WS, "voice_note"));
  assert.throws(() => rawKey("not-a-uuid", "card_photo", id), /workspace id/);
  assert.throws(() => rawKey(WS, "card_photo", "x"), /upload id/);
  assert.throws(() => rawKey(WS, "nope" as never, id), /purpose/);
  assert.equal(RAW_PREFIX, "raw/");
  assert.deepEqual([...UPLOAD_PURPOSES], ["import_whatsapp", "import_mbox", "card_photo", "voice_note"]);
});

test("uploadOrigin is the bucket's regional https endpoint, or null for a missing or unsafe value", () => {
  assert.equal(uploadOrigin(BUCKET, REGION), `https://${HOST}`);
  assert.equal(setup().storage.origin, `https://${HOST}`, "the adapter PUTs to the same origin the CSP allows");
  for (const [b, r] of [[undefined, REGION], [BUCKET, undefined], ["", REGION], ["has.dots.bucket", REGION], ["UPPER", REGION], ["ab", REGION], [BUCKET, "mars"], [BUCKET, "ap-south-1; x"], ["bad bucket", REGION]] as const) {
    assert.equal(uploadOrigin(b, r), null, `${b} ${r}`);
  }
});

test("a ticket is a presigned PUT under raw/ that signs the exact size, the type and If-None-Match, for 300 seconds at most", async () => {
  const { uploads } = setup({ session: "SESSION/token" });
  const r = await uploads.ticket(WS, PHOTO, { contentType: "Image/JPEG; charset=binary", sizeBytes: JPEG.length });
  assert.ok(r.ok);
  if (!r.ok) return;
  const t = r.ticket;
  assert.equal(t.key, `raw/${WS}/card_photo/00000000-0000-4000-8000-000000000001`);
  assert.deepEqual(t.headers, { "content-type": "image/jpeg", "if-none-match": "*" });
  assert.equal(t.method, "PUT");
  assert.equal(t.sizeBytes, JPEG.length);
  assert.equal(t.expiresSeconds, MAX_PRESIGN_SECONDS);
  const url = new URL(t.url);
  assert.equal(url.origin, `https://${HOST}`);
  assert.equal(url.pathname, `/${t.key}`);
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-length;content-type;host;if-none-match");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(url.searchParams.get("X-Amz-Security-Token"), "SESSION/token");
  assert.ok(!t.url.includes(SECRET) && !JSON.stringify(t).includes(SECRET));
});

test("tickets refuse an empty file, a file over the purpose's limit and a type the purpose does not take", async () => {
  const { uploads, s3 } = setup();
  assert.deepEqual(await uploads.ticket(WS, PHOTO, { contentType: "image/jpeg", sizeBytes: 0 }), { ok: false, code: "empty" });
  assert.deepEqual(await uploads.ticket(WS, PHOTO, { contentType: "image/jpeg", sizeBytes: 1.5 }), { ok: false, code: "empty" });
  assert.deepEqual(await uploads.ticket(WS, PHOTO, { contentType: "image/jpeg", sizeBytes: PHOTO.maxBytes + 1 }), { ok: false, code: "too_large" });
  assert.deepEqual(await uploads.ticket(WS, PHOTO, { contentType: "image/svg+xml", sizeBytes: 10 }), { ok: false, code: "type" });
  assert.deepEqual(await uploads.ticket(WS, PHOTO, { contentType: "", sizeBytes: 10 }), { ok: false, code: "type" });
  assert.ok((await uploads.ticket(WS, MBOX, { contentType: "application/octet-stream", sizeBytes: MBOX.maxBytes })).ok, "exactly the limit is accepted");
  assert.equal(s3.calls.length, 0, "a ticket makes no call to S3");
});

test("the browser PUT lands under raw/; S3 refuses another size, another type, an overwrite and an expired ticket", async () => {
  const { uploads, s3, advance } = setup();
  const r = await uploads.ticket(WS, PHOTO, { contentType: "image/jpeg", sizeBytes: JPEG.length });
  assert.ok(r.ok);
  if (!r.ok) return;
  const t = r.ticket;
  // A body of another size, or another Content-Type, breaks the signature: S3 stores nothing.
  assert.equal((await s3.browserPut(t.url, t.headers, JPEG.slice(1))).status, 403);
  assert.equal((await s3.browserPut(t.url, { ...t.headers, "content-type": "image/png" }, JPEG)).status, 403);
  const { "if-none-match": _drop, ...withoutCondition } = t.headers;
  assert.equal((await s3.browserPut(t.url, withoutCondition, JPEG)).status, 403, "the If-None-Match header is part of the signature");
  assert.equal(s3.objects.size, 0);
  assert.equal((await s3.browserPut(t.url, t.headers, JPEG)).status, 200);
  assert.deepEqual([...s3.objects.keys()], [t.key]);
  // The same URL cannot replace the object once it is there (If-None-Match: *).
  assert.equal((await s3.browserPut(t.url, t.headers, JPEG)).status, 412);
  // After 300 seconds the URL no longer works.
  const late = await uploads.ticket(WS, PHOTO, { contentType: "image/jpeg", sizeBytes: JPEG.length });
  assert.ok(late.ok);
  if (!late.ok) return;
  advance(301_000);
  assert.equal((await s3.browserPut(late.ticket.url, late.ticket.headers, JPEG)).status, 403);
});

test("received() checks the key, then HEAD and the first bytes, and deletes a file that breaks the rule", async () => {
  const { uploads, s3, storage } = setup();
  const r = await uploads.ticket(WS, PHOTO, { contentType: "image/jpeg", sizeBytes: JPEG.length });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(await uploads.received(WS, PHOTO, r.ticket.key), { ok: false, code: "missing" }, "not uploaded yet");
  await s3.browserPut(r.ticket.url, r.ticket.headers, JPEG);
  const got = await uploads.received(WS, PHOTO, r.ticket.key, { sizeBytes: JPEG.length });
  assert.ok(got.ok);
  if (!got.ok) return;
  assert.equal(got.sizeBytes, JPEG.length);
  assert.equal(got.contentType, "image/jpeg");
  assert.deepEqual([...got.firstBytes], [...JPEG.slice(0, SNIFF_BYTES)], "only the first bytes are read");
  const methods = s3.calls.map((c) => c.method);
  assert.deepEqual(methods.slice(-2), ["HEAD", "GET"]);
  // Another workspace's key, another purpose's key, or a key that is not a raw key never reaches S3.
  const before = s3.calls.length;
  for (const [ws, rule, key] of [[OTHER_WS, PHOTO, r.ticket.key], [WS, MBOX, r.ticket.key], [WS, PHOTO, "raw/../x"], [WS, PHOTO, 42]] as const) {
    assert.deepEqual(await uploads.received(ws, rule, key), { ok: false, code: "foreign" });
  }
  assert.equal(s3.calls.length, before);
  assert.deepEqual(await uploads.received(WS, PHOTO, r.ticket.key, { sizeBytes: 3 }), { ok: false, code: "size_mismatch" });
  // An object over the limit, of a refused type or empty (written outside a ticket) is refused and deleted.
  for (const [bytes, type, code] of [[new Uint8Array(PHOTO.maxBytes + 1), "image/jpeg", "too_large"], [JPEG, "text/html", "type"], [new Uint8Array(0), "image/jpeg", "empty"]] as const) {
    const key = rawKey(WS, "card_photo", "99999999-0000-4000-8000-000000000001");
    await storage.put(key, bytes, type);
    assert.deepEqual(await uploads.received(WS, PHOTO, key), { ok: false, code });
    assert.equal(s3.objects.has(key), false, `${code}: deleted`);
  }
});

test("read() returns the whole object within the limit, refuses more and foreign keys; discard() deletes", async () => {
  const { uploads, storage, s3 } = setup();
  const key = rawKey(WS, "import_mbox", "aaaaaaaa-0000-4000-8000-000000000001");
  await storage.put(key, new TextEncoder().encode("From a@example.test\n\nHello\n"), "application/mbox");
  const r = await uploads.read(WS, MBOX, key);
  assert.ok(r.ok && new TextDecoder().decode(r.bytes).startsWith("From a@example.test"));
  assert.deepEqual(await uploads.read(WS, { ...MBOX, maxBytes: 5 }, key), { ok: false, code: "too_large" });
  assert.deepEqual(await uploads.read(OTHER_WS, MBOX, key), { ok: false, code: "foreign" });
  await uploads.discard(key);
  assert.deepEqual(await uploads.read(WS, MBOX, key), { ok: false, code: "missing" });
  await uploads.discard(key); // already gone: fine
  await uploads.discard("not/a/raw/key"); // ignored, no call
  assert.ok(!s3.calls.some((c) => c.path === "/not/a/raw/key"));
});

test("open() streams within the limit; uri() names s3://bucket/key for Amazon Transcribe; stage() writes server-side bytes", async () => {
  const { uploads, s3 } = setup();
  const VOICE: UploadRule = { purpose: "voice_note", maxBytes: 5 * 1024 * 1024, contentTypes: ["audio/webm", "audio/ogg", "audio/mp4"] };
  const staged = await uploads.stage(WS, VOICE, new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2]), "audio/webm;codecs=opus");
  assert.ok(staged.ok);
  if (!staged.ok) return;
  assert.ok(isRawKeyOf(staged.key, WS, "voice_note"));
  assert.equal(s3.objects.get(staged.key)?.contentType, "audio/webm");
  assert.equal(uploads.uri(WS, VOICE, staged.key), `s3://${BUCKET}/${staged.key}`);
  assert.equal(uploads.uri(OTHER_WS, VOICE, staged.key), null);
  const opened = await uploads.open(WS, VOICE, staged.key);
  assert.ok(opened);
  assert.equal(opened.sizeBytes, 6);
  assert.deepEqual([...new Uint8Array(await new Response(opened.body).arrayBuffer())], [0x1a, 0x45, 0xdf, 0xa3, 1, 2]);
  assert.equal(await uploads.open(WS, { ...VOICE, maxBytes: 2 }, staged.key), null);
  assert.equal(await uploads.open(OTHER_WS, VOICE, staged.key), null);
  assert.deepEqual(await uploads.stage(WS, VOICE, new Uint8Array(0), "audio/webm"), { ok: false, code: "empty" });
  assert.deepEqual(await uploads.stage(WS, VOICE, new Uint8Array(3), "video/webm"), { ok: false, code: "type" });
  assert.deepEqual(await uploads.stage(WS, { ...VOICE, maxBytes: 2 }, new Uint8Array(3), "audio/webm"), { ok: false, code: "too_large" });
});

test("S3 errors carry the status only; a refusal's cleanup failing does not hide the refusal", async () => {
  const failing = createS3Storage({ region: REGION, bucket: BUCKET, credentials: { accessKeyId: KEY_ID, secretAccessKey: SECRET }, fetch: async () => new Response("secret body", { status: 500 }) });
  await assert.rejects(failing.head("raw/x"), (e: unknown) => e instanceof S3Error && e.status === 500 && !e.message.includes("secret"));
  await assert.rejects(failing.put("raw/x", new Uint8Array(1), "image/png"), (e: unknown) => e instanceof S3Error && e.status === 500);
  // HEAD says too large; the DELETE then fails: the answer is still too_large (the raw/ lifecycle rule removes it later).
  const storage = createS3Storage({
    region: REGION,
    bucket: BUCKET,
    credentials: { accessKeyId: KEY_ID, secretAccessKey: SECRET },
    fetch: async (_u, i) => (i?.method === "HEAD" ? new Response(null, { status: 200, headers: { "content-length": String(PHOTO.maxBytes + 1), "content-type": "image/jpeg" } }) : new Response("", { status: 503 })),
  });
  const key = rawKey(WS, "card_photo", "bbbbbbbb-0000-4000-8000-000000000001");
  assert.deepEqual(await createDirectUploads(storage).received(WS, PHOTO, key), { ok: false, code: "too_large" });
  assert.throws(() => setup().storage.uri("raw/../etc"), /invalid storage key/);
  await assert.rejects(setup().storage.presignUpload({ key: "raw/x", contentType: "image/jpeg\r\nx-evil: 1", sizeBytes: 1, expiresSeconds: 60 }), /invalid content type/);
  await assert.rejects(setup().storage.presignUpload({ key: "raw/x", contentType: "image/jpeg", sizeBytes: 0, expiresSeconds: 60 }), /invalid upload size/);
});

test("without S3 there are no direct uploads, so the routes keep their multipart path", () => {
  assert.equal(directUploadsFor(new SimulatorStorage()), null);
  assert.equal(directUploadsFor(null), null);
  assert.equal(directUploadsFor(undefined), null);
  assert.ok(directUploadsFor(setup().storage));
});

test("parseTicketRequest reads only a content type and a whole size", () => {
  assert.deepEqual(parseTicketRequest({ contentType: "IMAGE/PNG", sizeBytes: 12, kind: "x" }), { contentType: "image/png", sizeBytes: 12 });
  for (const bad of [null, [], "x", {}, { contentType: "image/png" }, { sizeBytes: 3 }, { contentType: "", sizeBytes: 3 }, { contentType: "a/b", sizeBytes: "3" }, { contentType: "a/b", sizeBytes: 1.5 }, { contentType: "x".repeat(300), sizeBytes: 3 }]) {
    assert.equal(parseTicketRequest(bad), null, JSON.stringify(bad));
  }
  assert.equal(normaliseType(" Text/Plain ; charset=utf-8"), "text/plain");
  assert.ok(TICKET_BODY_LIMIT >= 256 && TICKET_BODY_LIMIT <= 4096);
});

// ---------- the browser side ----------

/** A browser-like fetch: the App's ticket route (same origin) and the fake bucket. */
function browser(appAnswer: (body: Record<string, unknown>) => { status: number; json?: unknown; type?: string }) {
  const { uploads, s3 } = setup();
  const seen: { url: string; method: string; credentials?: string; headers?: Record<string, string> }[] = [];
  const f = async (url: string, init: { method: string; headers?: Record<string, string>; body?: string | Blob; credentials?: string }) => {
    seen.push({ url, method: init.method, credentials: init.credentials, headers: init.headers });
    if (url.startsWith("/")) {
      const a = appAnswer(JSON.parse(String(init.body)) as Record<string, unknown>);
      return { ok: a.status >= 200 && a.status < 300, status: a.status, type: (a.type ?? "basic") as ResponseType, json: async () => a.json };
    }
    const r = await s3.fetch(url, { method: init.method, headers: { ...init.headers, "content-length": String((init.body as Blob).size) }, body: init.body as Blob });
    return { ok: r.ok, status: r.status, type: "cors" as ResponseType, json: async () => ({}) };
  };
  return { uploads, s3, seen, f };
}

test("uploadDirect asks for a ticket, PUTs the file to the bucket without cookies and answers the key", async () => {
  let ticketBody: unknown;
  const b = browser(() => ({ status: 200, json: ticketBody }));
  const r0 = await b.uploads.ticket(WS, PHOTO, { contentType: "image/jpeg", sizeBytes: JPEG.length });
  ticketBody = r0;
  const file = new Blob([JPEG], { type: "image/jpeg" });
  const r = await uploadDirect("/api/captures/upload", file, b.f, { purpose: "card_photo" });
  assert.ok(r.ok);
  if (!r.ok || !r0.ok) return;
  assert.equal(r.key, r0.ticket.key);
  assert.equal(b.s3.objects.get(r.key)?.bytes.length, JPEG.length);
  assert.equal(b.seen[0]!.credentials, "same-origin");
  assert.equal(b.seen[1]!.credentials, "omit", "no cookie goes to the bucket");
  assert.deepEqual(b.seen[1]!.headers, { "content-type": "image/jpeg", "if-none-match": "*" });
});

test("uploadDirect reports a refusal with the route's code, a signed-out session and a network failure", async () => {
  const file = new Blob([JPEG], { type: "image/jpeg" });
  const cases: [ReturnType<typeof browser>, BrowserUploadResult][] = [
    [browser(() => ({ status: 400, json: { ok: false, code: "too_large" } })), { ok: false, reason: "refused", code: "too_large" }],
    [browser(() => ({ status: 400, json: { ok: false, code: "<script>" } })), { ok: false, reason: "refused", code: "refused" }],
    [browser(() => ({ status: 0, type: "opaqueredirect" })), { ok: false, reason: "signed_out" }],
    [browser(() => ({ status: 503, json: null })), { ok: false, reason: "offline" }],
    [browser(() => ({ status: 200, json: { ok: true, ticket: { key: "k", url: "http://plain.example.test/x", method: "PUT", headers: {}, expiresSeconds: 300, sizeBytes: JPEG.length } } })), { ok: false, reason: "refused", code: "refused" }],
  ];
  for (const [b, want] of cases) assert.deepEqual(await uploadDirect("/api/x", file, b.f), want);
  const offline = await uploadDirect("/api/x", file, async () => {
    throw new TypeError("Failed to fetch");
  });
  assert.deepEqual(offline, { ok: false, reason: "offline" });
  // A ticket for another size is not used.
  const b = browser(() => ({ status: 200, json: { ok: true, ticket: { key: "k", url: `https://${HOST}/k`, method: "PUT", headers: {}, expiresSeconds: 300, sizeBytes: 1 } } }));
  assert.deepEqual(await uploadDirect("/api/x", file, b.f), { ok: false, reason: "refused", code: "size_mismatch" });
  assert.equal(b.seen.length, 1, "no PUT");
});

test("readTicket and typeForUpload read only what the browser needs", () => {
  assert.equal(readTicket(null), null);
  assert.equal(readTicket({ ok: true, ticket: { key: "k", url: "https://x.example.test/k", method: "POST", headers: {}, expiresSeconds: 1, sizeBytes: 1 } }), null);
  assert.equal(readTicket({ ok: true, ticket: { key: "k", url: "https://x.example.test/k", method: "PUT", headers: { a: 1 }, expiresSeconds: 1, sizeBytes: 1 } }), null);
  assert.equal(typeForUpload({ type: "" }), "application/octet-stream");
  assert.equal(typeForUpload({ type: "Image/PNG" }), "image/png");
});

test("storage_delete deletes the job's own raw object, ignores any other key, and is safe to run twice", async () => {
  const { storageDeleteHandler, STORAGE_DELETE_QUEUE } = await import("../../src/platform/storage/delete-job.ts");
  const { storage, s3 } = setup();
  const key = rawKey(WS, "card_photo", "cccccccc-0000-4000-8000-000000000001");
  await storage.put(key, JPEG, "image/jpeg");
  const staged = storageDeleteHandler({ storage: () => storage });
  assert.ok(isStaged(staged), "the S3 call runs with no job transaction open (W3-L1)");
  const job = (payload: Record<string, unknown>, workspaceId = WS) => ({ id: "j1", workspaceId, queue: STORAGE_DELETE_QUEUE, payload, idempotencyKey: `storage_delete:${String(payload.key)}`, attempts: 0, leaseToken: "t" });
  const tx = { query: async () => ({ rows: [] }) };
  const handler = (j: ReturnType<typeof job>, client: typeof tx) => callHandler(staged, j, client);
  await handler(job({ key }, OTHER_WS), tx);
  assert.ok(s3.objects.has(key), "another workspace's job cannot delete it");
  await handler(job({ key: "raw/../x" }), tx);
  await handler(job({}), tx);
  assert.ok(s3.objects.has(key));
  await handler(job({ key }), tx);
  assert.equal(s3.objects.has(key), false);
  await handler(job({ key }), tx);
  assert.equal(STORAGE_DELETE_QUEUE, "storage_delete", "the queue name migration 0048's trigger uses");
  // The Simulator holds no uploads, so there is nothing to delete; a port that is not ready makes the job retry.
  await callHandler(storageDeleteHandler({ storage: () => new SimulatorStorage() }), job({ key }), tx);
  await assert.rejects(callHandler(storageDeleteHandler({ storage: () => undefined }), job({ key }), tx), /not ready/);
});

test("readTicketBody refuses a missing, oversize or non-object body before the ticket is made", async () => {
  const { readTicketBody } = await import("../../src/platform/storage/direct-upload.ts");
  const req = (body: string, length: string | null = String(body.length)) => new Request("https://app.example.test/api/x", { method: "POST", body, headers: length === null ? {} : { "content-length": length } });
  assert.deepEqual(await readTicketBody(req('{"contentType":"image/png","sizeBytes":5}')), { ok: true, body: { contentType: "image/png", sizeBytes: 5 } });
  assert.deepEqual(await readTicketBody(req("x".repeat(TICKET_BODY_LIMIT + 1))), { ok: false, code: "too_large" });
  assert.deepEqual(await readTicketBody(req("{}", "999999")), { ok: false, code: "too_large" });
  assert.deepEqual(await readTicketBody(req('{"a":1}', null)), { ok: false, code: "invalid" });
  assert.deepEqual(await readTicketBody(req("[1,2]")), { ok: false, code: "invalid" });
  assert.deepEqual(await readTicketBody(req("{nope")), { ok: false, code: "invalid" });
});

test("createUploader falls back to the file once the site says not_direct, and asks only once", async () => {
  const { createUploader } = await import("../../src/platform/storage/browser-upload.ts");
  let asked = 0;
  const f = async () => (asked++, { ok: false, status: 404, type: "basic" as ResponseType, json: async () => ({ ok: false, code: "not_direct" }) });
  const u = createUploader("/api/captures/upload", f);
  const file = new Blob([JPEG], { type: "image/jpeg" });
  assert.deepEqual(await u.upload(file), { ok: true, key: null });
  assert.deepEqual(await u.upload(file), { ok: true, key: null });
  assert.equal(asked, 1);
  // With S3 the key comes back; a refusal is passed on.
  let ticketBody: unknown;
  const b = browser(() => ({ status: 200, json: ticketBody }));
  ticketBody = await b.uploads.ticket(WS, PHOTO, { contentType: "image/jpeg", sizeBytes: JPEG.length });
  const live = await createUploader("/api/captures/upload", b.f).upload(file, { purpose: "card_photo" });
  assert.ok(live.ok && typeof live.key === "string" && live.key.startsWith(`raw/${WS}/card_photo/`));
  const no = await createUploader("/api/x", browser(() => ({ status: 422, json: { ok: false, code: "not_image" } })).f).upload(file);
  assert.deepEqual(no, { ok: false, reason: "refused", code: "not_image" });
  const worded = await createUploader("/api/x", browser(() => ({ status: 422, json: { ok: false, code: "not_image", message: "This file is not a JPEG or PNG photo." } })).f).upload(file);
  assert.deepEqual(worded, { ok: false, reason: "refused", code: "not_image", message: "This file is not a JPEG or PNG photo." });
});
