// Upload_Service: one test per refusal and per rule. AC-R29.1, AC-R29.2, AC-R29.3, AC-R29.4, AC-R29.5a, AC-R29.7, AC-R29.8, AC-R41.2
import { S3ObjectTooLarge } from "../../src/platform/ports/index.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  RESPONSIBILITY_NOTICE, SIZE_LIMITS, URL_TTL_SECONDS, ZIP_MAX_ENTRIES, createInMemoryUploadHashStore, createUploadService, inspect, sniff,
} from "../../src/modules/upload/index.ts";
import { SimulatorStorage } from "../../src/platform/simulators/index.ts";
import { CTX, WS2 } from "./consent-fakes.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const MB = 1024 * 1024;

/** Minimal zip with stored entries. `usize` forges the declared uncompressed size. */
function zip(files: { name: string; data?: Uint8Array; usize?: number; csize?: number }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc(f.name);
    const body = f.data ?? new Uint8Array(0);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint32(18, body.length, true);
    lh.setUint32(22, body.length, true);
    lh.setUint16(26, name.length, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint32(20, f.csize ?? body.length, true);
    ch.setUint32(24, f.usize ?? body.length, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    parts.push(new Uint8Array(lh.buffer), name, body);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, central.reduce((n, c) => n + c.length, 0), true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) (out.set(c, p), (p += c.length));
  return out;
}

const CHAT = enc("12/03/2024, 10:00 - A Test: hello");
const MBOX = enc("From a@example.com Mon Dec  2 10:00:00 2024\nSubject: Hi\n\nBody\n");
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const HEIC = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0]);

function setup() {
  const storage = new SimulatorStorage();
  const hashes = createInMemoryUploadHashStore();
  let n = 0;
  const svc = createUploadService({ storage, hashes, newId: () => `up${++n}` });
  return { storage, svc };
}

test("an oversize file is refused with the limit stated, for each kind (AC-R29.1)", async () => {
  const { svc } = setup();
  const cases = [["whatsapp", "50 MB"], ["mbox", "200 MB"], ["image", "10 MB"]] as const;
  for (const [kind, limit] of cases) {
    const r = await svc.requestUpload({ kind, sizeBytes: SIZE_LIMITS[kind] + 1 }, CTX);
    assert.ok(!r.ok && r.code === "too_large");
    assert.match(r.reason, new RegExp(limit));
    assert.ok((await svc.requestUpload({ kind, sizeBytes: SIZE_LIMITS[kind] }, CTX)).ok);
  }
});

test("received bytes over the limit are refused even when the declared size was small (AC-R29.1)", () => {
  const r = inspect("image", new Uint8Array(10 * MB + 1));
  assert.ok(!r.ok && r.code === "too_large" && /10 MB/.test(r.reason));
});

test("an empty file is refused (AC-R29.1)", async () => {
  const { svc } = setup();
  const r = await svc.requestUpload({ kind: "mbox", sizeBytes: 0 }, CTX);
  assert.ok(!r.ok && r.code === "empty");
  assert.ok(!inspect("whatsapp", new Uint8Array(0)).ok);
});

test("a presigned URL is short lived, scoped to the Workspace and carries the responsibility notice (AC-R29.2, AC-R29.8)", async () => {
  const { svc } = setup();
  const r = await svc.requestUpload({ kind: "whatsapp", sizeBytes: 1000 }, CTX);
  assert.ok(r.ok);
  assert.equal(r.expiresSeconds, URL_TTL_SECONDS);
  assert.ok(URL_TTL_SECONDS <= 900);
  assert.ok(r.key.startsWith(`${CTX.workspaceId}/`));
  assert.match(r.url, new RegExp(`expires=${URL_TTL_SECONDS}`));
  assert.equal(r.notice, RESPONSIBILITY_NOTICE);
  assert.match(RESPONSIBILITY_NOTICE, /responsible for the personal data of other people/);
  const m = await svc.requestUpload({ kind: "mbox", sizeBytes: 1000 }, CTX);
  assert.ok(m.ok && m.notice === RESPONSIBILITY_NOTICE);
});

test("content sniffing ignores the declared type and the name: a zip declared as an image is refused (AC-R29.3)", async () => {
  const { svc, storage } = setup();
  const t = await svc.requestUpload({ kind: "image", sizeBytes: 100, declaredType: "image/jpeg" }, CTX);
  assert.ok(t.ok);
  storage.put(t.key, zip([{ name: "_chat.txt", data: CHAT }]));
  const r = await svc.process(t.key, "image", CTX, async () => "never");
  assert.ok(!r.ok && r.code === "type_mismatch" && /zip/.test(r.reason));
});

test("sniffing recognises each type from content alone (AC-R29.3)", () => {
  assert.equal(sniff(JPEG), "jpeg");
  assert.equal(sniff(PNG), "png");
  assert.equal(sniff(HEIC), "heic");
  assert.equal(sniff(CHAT), "text");
  assert.equal(sniff(MBOX), "mbox");
  assert.equal(sniff(zip([{ name: "a.txt", data: CHAT }])), "zip");
  assert.equal(sniff(new Uint8Array([0x00, 0x01, 0x02, 0x03])), "unknown");
  assert.equal(sniff(new Uint8Array([0x4d, 0x5a, 0x90, 0x00])), "unknown");
});

test("a binary file declared as a mailbox is refused as an unsupported type (AC-R29.3)", () => {
  const r = inspect("mbox", new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]));
  assert.ok(!r.ok && r.code === "unsupported_type");
});

test("a plain text file that is not a mailbox is refused as a mailbox export (AC-R29.3)", () => {
  const r = inspect("mbox", CHAT);
  assert.ok(!r.ok && r.code === "type_mismatch");
  assert.ok(inspect("mbox", MBOX).ok);
});

test("a HEIC photo the server receives asks for JPEG or PNG (AC-R29.3)", () => {
  const r = inspect("image", HEIC);
  assert.ok(!r.ok && r.code === "heic_unsupported" && /JPEG or PNG/.test(r.reason));
});

test("a zip with a path traversal entry is rejected with the reason (AC-R29.4)", () => {
  for (const name of ["../evil.txt", "chat/../../evil.txt", "/etc/passwd", "C:\\win\\evil.txt", "..\\evil.txt"]) {
    const r = inspect("whatsapp", zip([{ name: "_chat.txt", data: CHAT }, { name, data: enc("x") }]));
    assert.ok(!r.ok && r.code === "zip_path_traversal", name);
    assert.match(r.reason, /outside its own folder/);
  }
  assert.ok(inspect("whatsapp", zip([{ name: "chat/_chat.txt", data: CHAT }, { name: "chat/a..b.jpg", data: enc("x") }])).ok);
});

test("a zip that expands far beyond its size is rejected with the reason (AC-R29.4)", () => {
  const ratio = inspect("whatsapp", zip([{ name: "a.bin", data: enc("x"), usize: 500 * MB, csize: 1000 }]));
  assert.ok(!ratio.ok && ratio.code === "zip_expansion_bomb" && /grows more than 100 times/.test(ratio.reason));
  const bigTxt = inspect("whatsapp", zip([{ name: "_chat.txt", data: enc("x"), usize: 51 * MB, csize: 40 * MB }]));
  assert.ok(!bigTxt.ok && bigTxt.code === "zip_expansion_bomb" && /50 MB/.test(bigTxt.reason));
  const total = inspect("whatsapp", zip([1, 2, 3].map((i) => ({ name: `m${i}.bin`, data: enc("x"), usize: 400 * MB, csize: 400 * MB }))));
  assert.ok(!total.ok && total.code === "zip_expansion_bomb" && /in total/.test(total.reason));
  const many = inspect("whatsapp", zip(Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_, i) => ({ name: `f${i}`, data: enc("x") }))));
  assert.ok(!many.ok && many.code === "zip_expansion_bomb" && /files/.test(many.reason));
});

test("a damaged zip is refused, not thrown (AC-R29.4)", () => {
  const z = zip([{ name: "_chat.txt", data: CHAT }]);
  const r = inspect("whatsapp", z.subarray(0, z.length - 10));
  assert.ok(!r.ok && r.code === "zip_unreadable");
});

test("the raw file is deleted after processing, after a refusal and after a handler error (AC-R29.5a)", async () => {
  const { svc, storage } = setup();
  const put = async (bytes: Uint8Array) => {
    const t = await svc.requestUpload({ kind: "whatsapp", sizeBytes: bytes.length }, CTX);
    assert.ok(t.ok);
    storage.put(t.key, bytes);
    return t.key;
  };
  const ok = await put(CHAT);
  assert.ok((await svc.process(ok, "whatsapp", CTX, async (b) => b.length)).ok);
  assert.equal(await storage.get(ok), null);

  const bad = await put(new Uint8Array([0, 1, 2, 3]));
  assert.ok(!(await svc.process(bad, "whatsapp", CTX, async () => 1)).ok);
  assert.equal(await storage.get(bad), null);

  const boom = await put(enc("12/03/2024, 10:00 - B Test: other"));
  await assert.rejects(svc.process(boom, "whatsapp", CTX, async () => { throw new Error("parse failed"); }), /parse failed/);
  assert.equal(await storage.get(boom), null);
});

test("the same file imported twice into a Workspace adds nothing; another Workspace is independent (AC-R29.7)", async () => {
  const { svc, storage } = setup();
  let runs = 0;
  const upload = async (ctx = CTX) => {
    const t = await svc.requestUpload({ kind: "mbox", sizeBytes: MBOX.length }, ctx);
    assert.ok(t.ok);
    storage.put(t.key, MBOX);
    return svc.process(t.key, "mbox", ctx, async () => void runs++);
  };
  const first = await upload();
  assert.ok(first.ok && !first.duplicate);
  const second = await upload();
  assert.ok(second.ok && second.duplicate && second.contentHash === (first.ok && first.contentHash));
  assert.equal(runs, 1);
  const other = await upload({ workspaceId: WS2, clockOffsetDays: 0 });
  assert.ok(other.ok && !other.duplicate);
  assert.equal(runs, 2);
});

test("a failed import can be retried: the hash is only kept after the handler succeeds (AC-R29.7)", async () => {
  const { svc, storage } = setup();
  const attempt = async (fn: () => Promise<void>) => {
    const t = await svc.requestUpload({ kind: "whatsapp", sizeBytes: CHAT.length }, CTX);
    assert.ok(t.ok);
    storage.put(t.key, CHAT);
    return svc.process(t.key, "whatsapp", CTX, fn);
  };
  await assert.rejects(attempt(async () => { throw new Error("worker crashed"); }), /worker crashed/);
  const retry = await attempt(async () => {});
  assert.ok(retry.ok && !retry.duplicate);
});

test("a key from another Workspace or a missing file is refused and never read (AC-R29.3)", async () => {
  const { svc, storage } = setup();
  storage.put(`${WS2}/secret`, CHAT);
  const foreign = await svc.process(`${WS2}/secret`, "whatsapp", CTX, async () => "leak");
  assert.ok(!foreign.ok && foreign.code === "unknown_file");
  assert.ok(await storage.get(`${WS2}/secret`), "another Workspace's file is not deleted");
  const missing = await svc.process(`${CTX.workspaceId}/nothing`, "whatsapp", CTX, async () => "x");
  assert.ok(!missing.ok && missing.code === "unknown_file");
});

test("the service reads only uploaded export files: it imports no network or mail client (AC-R41.2)", () => {
  const src = readFileSync(new URL("../../src/modules/upload/index.ts", import.meta.url), "utf8");
  const imports = [...src.matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(imports.every((i) => i!.startsWith(".") || i === "node:crypto"), imports.join(", "));
});

test("a hash claimed by a crashed Worker is retried after its lease, but a live claim and a finished import stay duplicates (AC-R29.7)", async () => {
  let clock = 0;
  const hashes = createInMemoryUploadHashStore({ now: () => clock, leaseMs: 1000 });
  const storage = new SimulatorStorage();
  let n = 0;
  const svc = createUploadService({ storage, hashes, newId: () => `lease${++n}` });
  const { sha256Hex } = await import("../../src/modules/upload/index.ts");
  const h = sha256Hex(CHAT);
  assert.equal(await hashes.markIfNew(CTX.workspaceId, h), true); // the Worker claimed it, then died
  const put = async () => {
    const t = await svc.requestUpload({ kind: "whatsapp", sizeBytes: CHAT.length }, CTX);
    assert.ok(t.ok);
    storage.put(t.key, CHAT);
    return t.key;
  };
  const live = await svc.process(await put(), "whatsapp", CTX, async () => "x");
  assert.ok(live.ok && live.duplicate);
  clock = 2000;
  const retried = await svc.process(await put(), "whatsapp", CTX, async () => "x");
  assert.ok(retried.ok && !retried.duplicate);
  clock = 10_000_000;
  const again = await svc.process(await put(), "whatsapp", CTX, async () => "x");
  assert.ok(again.ok && again.duplicate);
});

test("a failed raw file delete keeps the import result and is reported for a retry sweep (AC-R29.5a)", async () => {
  const inner = new SimulatorStorage();
  const failed: string[] = [];
  const storage = Object.assign(Object.create(inner), {
    get: (k: string) => inner.get(k),
    delete: async () => {
      throw new Error("storage down");
    },
  });
  const svc = createUploadService({ storage, hashes: createInMemoryUploadHashStore(), newId: () => "d1", onDeleteFailed: (k) => void failed.push(k) });
  const t = await svc.requestUpload({ kind: "whatsapp", sizeBytes: CHAT.length }, CTX);
  assert.ok(t.ok);
  inner.put(t.key, CHAT);
  const r = await svc.process(t.key, "whatsapp", CTX, async () => "imported");
  assert.ok(r.ok && !r.duplicate && r.result === "imported");
  assert.deepEqual(failed, [t.key]);
});

test("a zip64 archive gets its own refusal, not the expansion bomb message (AC-R29.4)", () => {
  const r = inspect("whatsapp", zip([{ name: "_chat.txt", data: CHAT, usize: 0xffffffff, csize: 0xffffffff }]));
  assert.ok(!r.ok && r.code === "zip64_unsupported" && !/bomb/.test(r.reason));
});

test("process reads with the kind's size limit and maps S3ObjectTooLarge to the typed refusal", async () => {
  const seen: unknown[] = [];
  const storage = {
    kind: "s3" as const,
    presignPut: async () => "u",
    get: async (_k: string, o?: { maxBytes?: number }) => {
      seen.push(o?.maxBytes);
      throw new S3ObjectTooLarge(o!.maxBytes!);
    },
    delete: async () => {},
  };
  const svc = createUploadService({ storage, hashes: createInMemoryUploadHashStore() });
  const r = await svc.process(`${CTX.workspaceId}/x`, "image", CTX, async () => 1);
  assert.ok(!r.ok && r.code === "too_large");
  assert.match(r.reason, /10 MB/);
  assert.deepEqual(seen, [SIZE_LIMITS.image]);
});
