// Postgres test for imports from S3 uploads (CR-02 W3-L3; CR2-R37.1; AC-R29.7): the browser's file is in the bucket, the Web
// process starts the import "pending" with an import_receive job, and the Worker reads the file, opens the question with the
// real hash and text, and deletes the object; the same file again is refused and names the earlier import; a broken file is
// refused with its words. The real S3 adapter runs against the fake endpoint (tests/unit/s3-fake.ts).
// SKIPPED unless AP_TEST_DATABASE_URL is set.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { createPgImportWriteStore } from "../../src/modules/imports/pg-store.ts";
import { answerWhatsapp, IMPORT_RECEIVE_QUEUE, IMPORT_UPLOAD_RULES, startImport, startUploadedImport } from "../../src/modules/imports/index.ts";
import { importReceiveHandlers } from "../../src/modules/imports/receive-job.ts";
import { callHandler } from "../../src/platform/jobs/index.ts";
import { createDirectUploads } from "../../src/platform/storage/direct-upload.ts";
import { createS3Storage } from "../../src/platform/storage/s3.ts";
import { asRole, newWorkspace, openPool, skip } from "./pg-helpers.ts";
import { fakeS3 } from "./s3-fake.ts";

const CHAT = ["12/03/2024, 10:00 - Asha: Hi, price for 20 chairs?", "13/03/2024, 10:05 - Ravi: Rs 40,000 for 20 chairs"].join("\n");
const KEY_ID = ["AKIA", "IMPORTTEST00001"].join("");

test("an S3 upload becomes a pending import, the Worker opens its question and deletes the file; a repeat is refused", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = (await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws]))).rows[0].id as string;
    const tx = createPgTx(pool as unknown as PgPool);
    const store = createPgImportWriteStore(tx.client);
    const s3 = fakeS3({ host: "ap-imp.s3.ap-south-1.amazonaws.com", region: "ap-south-1", secrets: { [KEY_ID]: "import-test-secret" }, now: () => new Date() });
    const uploads = createDirectUploads(createS3Storage({ bucket: "ap-imp", region: "ap-south-1", credentials: { accessKeyId: KEY_ID, secretAccessKey: "import-test-secret" }, fetch: s3.fetch }));
    const put = async (bytes: Uint8Array) => {
      const t = await uploads.ticket(ws, IMPORT_UPLOAD_RULES.whatsapp, { contentType: "text/plain", sizeBytes: bytes.length });
      assert.ok(t.ok);
      if (!t.ok) throw new Error("no ticket");
      assert.equal((await s3.browserPut(t.ticket.url, t.ticket.headers, bytes)).status, 200);
      const got = await uploads.received(ws, IMPORT_UPLOAD_RULES.whatsapp, t.ticket.key);
      assert.ok(got.ok);
      if (!got.ok) throw new Error("not received");
      return got;
    };
    const jobs = () => asRole(pool, "ap_app", ws, async (q) => (await q("SELECT payload FROM jobs WHERE workspace_id = $1::uuid AND queue = $2 ORDER BY created_at", [ws, IMPORT_RECEIVE_QUEUE])).rows.map((r) => r.payload as { importId: string; kind: string; key: string }));
    const run = async (p: { importId: string; kind: string; key: string }) => {
      const h = importReceiveHandlers({ client: tx.client, uploads: () => uploads })[IMPORT_RECEIVE_QUEUE]!;
      await callHandler(h, { id: "j", workspaceId: ws, queue: IMPORT_RECEIVE_QUEUE, payload: p, idempotencyKey: `${IMPORT_RECEIVE_QUEUE}:${p.importId}`, attempts: 1, leaseToken: "t" }, tx.client);
    };

    const bytes = new TextEncoder().encode(`${CHAT}\n${ws}`);
    const got = await put(bytes);
    const started = await startUploadedImport(store, ws, member, "whatsapp", got);
    assert.ok(started.ok && !started.duplicate);
    const id = started.ok ? started.id : "";
    assert.equal((await store.get(ws, id))?.status, "pending");
    assert.equal((await store.get(ws, id))?.pendingText, null, "nothing of the file is in Postgres yet");
    const [job] = await jobs();
    assert.deepEqual(job, { importId: id, kind: "whatsapp", key: got.key });
    await run(job!);
    const row = await store.get(ws, id);
    assert.equal(row?.status, "needs_answer");
    assert.equal(row?.pendingText?.startsWith("12/03/2024"), true);
    assert.equal(s3.objects.has(got.key), false, "the file is deleted from S3 once read");
    await run(job!); // a retry after success changes nothing
    assert.equal((await store.get(ws, id))?.status, "needs_answer");
    assert.deepEqual(await answerWhatsapp(store, ws, id, member, { me: "Ravi" }), { ok: true, status: "processing" });

    // The same file through the Web path is the existing import; through S3 again it is refused and names the earlier one.
    const again = await startImport(store, ws, member, "whatsapp", bytes);
    assert.ok(again.ok && again.duplicate && again.id === id);
    const second = await put(bytes);
    const s2 = await startUploadedImport(store, ws, member, "whatsapp", second);
    assert.ok(s2.ok);
    await run((await jobs()).find((j) => s2.ok && j.importId === s2.id)!);
    const dup = await asRole(pool, "ap_app", ws, async (q) => (await q("SELECT status, counts, errors FROM imports WHERE id = $1::uuid", [s2.ok ? s2.id : ""])).rows[0]);
    assert.equal(dup.status, "refused");
    assert.deepEqual(dup.counts, { duplicateOf: id });
    assert.match(JSON.stringify(dup.errors), /imported before/);

    // A file that is not a chat export is refused with its words, and its object is gone too.
    const bad = await put(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
    const s3b = await startUploadedImport(store, ws, member, "whatsapp", bad);
    assert.ok(s3b.ok);
    await run((await jobs()).find((j) => s3b.ok && j.importId === s3b.id)!);
    const refused = await store.get(ws, s3b.ok ? s3b.id : "");
    assert.equal(refused?.status, "refused");
    assert.equal(s3.objects.has(bad.key), false);
    // A key of another purpose is not started at all.
    const wrong = await startUploadedImport(store, ws, member, "mbox", got);
    assert.deepEqual(wrong.ok ? null : wrong.code, "unknown_file");
  } finally {
    await pool.end();
  }
});
