// Postgres tests for the Review_Queue actions (task 17.4) and card review (task 21.1), migration 0019.
// AC-R7.1, AC-R7.2, AC-R7.3, AC-R7.4, AC-R8.3, AC-R4.5, AC-R29.5a, AC-R33.9.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app). Written without a database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgReviewActionStore } from "../../src/views/review-actions-store.ts";
import { loadAcceptAllRecords, loadDuplicateRecords, loadReviewRecords } from "../../src/views/review-store.ts";
import { createPgFactStore } from "../../src/modules/extract/pipeline/pg-store.ts";
import { createIdentityResolver } from "../../src/modules/identity/index.ts";
import { createPgIdentityStore } from "../../src/modules/identity/pg-store.ts";
import { confirmCardReview, finishCapture, loadCaptureForReview, readCaptureImage } from "../../src/modules/capture/pg-store.ts";
import type { ExtractedCard } from "../../src/modules/cards/index.ts";
import { asRole, hasCode, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const ctxOf = (workspaceId: string) => ({ workspaceId, clockOffsetDays: 0 });

async function memberOf(pool: Pool, ws: string): Promise<string> {
  return (await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'staff') RETURNING id", [ws]))).rows[0].id as string;
}

/** One pipeline Fact and, for a low one, its review item. Returns both ids. */
async function seedFact(pool: Pool, ws: string, importRef: string, kind: string, value: string, confidence: "high" | "medium" | "low", sourceRef: string) {
  return asRole(pool, "ap_app", ws, async (q) => {
    const fact = (await q(
      "INSERT INTO facts (workspace_id, import_ref, kind, value, quote, source_ref, confidence_label) VALUES ($1::uuid, $2, $3, $4::jsonb, $5, $6, $7) RETURNING id",
      [ws, importRef, kind, JSON.stringify(value), value, sourceRef, confidence],
    )).rows[0].id as string;
    const item = confidence === "low"
      ? ((await q(
          "INSERT INTO review_items (workspace_id, import_ref, reason, detail, source_ref, fact_id) VALUES ($1::uuid, $2, 'low_confidence', 'Check it', $3, $4::uuid) RETURNING id",
          [ws, importRef, sourceRef, fact],
        )).rows[0].id as string)
      : null;
    return { fact, item };
  });
}

test("confirm, edit and reject change the Fact, close the item, audit the change and steer identity resolution", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = await memberOf(pool, ws);
    const client = poolClient(pool);
    const store = createPgReviewActionStore(client);
    const ctx = ctxOf(ws);
    const a = await seedFact(pool, ws, "imp-a", "email", "asha@example.com", "low", "s1");
    const b = await seedFact(pool, ws, "imp-a", "phone", "+91 99999 01234", "low", "s2");
    const c = await seedFact(pool, ws, "imp-a", "name", "Ravi", "low", "s3");
    assert.equal((await loadReviewRecords(client, ws)).length, 3);
    assert.equal((await createPgFactStore(client).accepted(ws)).length, 0, "low facts wait");

    assert.equal(await store.confirm(a.item!, member, ctx), "done");
    assert.equal(await store.confirm(a.item!, member, ctx), "decided");
    assert.equal(await store.edit(b.item!, "+91 99999 01235", member, ctx), "done");
    assert.equal(await store.reject(c.item!, member, ctx), "done");

    const accepted = await createPgFactStore(client).accepted(ws);
    assert.deepEqual(accepted.map((f) => f.value).sort(), ["+91 99999 01235", "asha@example.com"], "confirmed and edited facts feed resolution; the rejected one does not");
    assert.equal((await loadReviewRecords(client, ws)).length, 0, "decided items leave the list");

    const rows = await asRole(pool, "ap_app", ws, async (q) => ({
      facts: (await q("SELECT id, status, value #>> '{}' AS v, original_value #>> '{}' AS o FROM facts WHERE workspace_id = $1::uuid ORDER BY ord", [ws])).rows,
      items: (await q("SELECT resolution, resolved_by FROM review_items WHERE workspace_id = $1::uuid ORDER BY ord", [ws])).rows,
      audit: (await q("SELECT action, entity_id, after FROM audit_log WHERE workspace_id = $1::uuid ORDER BY created_at, id", [ws])).rows,
      jobs: (await q("SELECT queue, idempotency_key FROM jobs WHERE workspace_id = $1::uuid ORDER BY idempotency_key", [ws])).rows,
    }));
    assert.deepEqual(rows.facts.map((f) => [f.status, f.v, f.o]), [["confirmed", "asha@example.com", null], ["confirmed", "+91 99999 01235", "+91 99999 01234"], ["rejected", "Ravi", null]]);
    assert.deepEqual(rows.items.map((i) => [i.resolution, i.resolved_by]), [["confirmed", member], ["edited", member], ["rejected", member]]);
    assert.deepEqual(rows.audit.map((r) => r.action).sort(), ["review.confirm", "review.edit", "review.reject"]);
    assert.ok(!JSON.stringify(rows.audit).includes("01235"), "the new value is not in the audit log");
    assert.deepEqual(rows.jobs.map((j) => j.queue), ["pipeline_resolve", "pipeline_resolve"]);

    // A retried extract job does not overwrite a reviewed Fact.
    await createPgFactStore(client).save([{ id: String(rows.facts[1].id).replace(/-/g, ""), workspaceId: ws, importId: "imp-a", kind: "phone", value: "+91 99999 01234", quote: "+91 99999 01234", sourceId: "s2", confidence: "low", simulated: false }]);
    const after = await asRole(pool, "ap_app", ws, (q) => q("SELECT status, value #>> '{}' AS v FROM facts WHERE id = $1::uuid", [rows.facts[1].id]));
    assert.deepEqual([after.rows[0].status, after.rows[0].v], ["confirmed", "+91 99999 01235"]);

    await assert.rejects(asRole(pool, "ap_app", ws, (q) => q("UPDATE facts SET status = 'maybe' WHERE workspace_id = $1::uuid", [ws])), hasCode("23514"));
  } finally {
    await pool.end();
  }
});

test("accept all confirms one import's high-confidence Facts only (AC-R7.3)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = await memberOf(pool, ws);
    const client = poolClient(pool);
    await seedFact(pool, ws, "imp-a", "email", "asha@example.com", "high", "s1");
    await seedFact(pool, ws, "imp-a", "name", "Asha", "high", "s1");
    await seedFact(pool, ws, "imp-a", "organisation", "Lakshmi", "medium", "s1");
    await seedFact(pool, ws, "imp-b", "name", "Ravi", "high", "s2");
    assert.deepEqual((await loadAcceptAllRecords(client, ws)).map((r) => [r.importId, r.count]).sort(), [["imp-a", 2], ["imp-b", 1]]);
    assert.equal(await createPgReviewActionStore(client).acceptAll("imp-a", member, ctxOf(ws)), 2);
    assert.equal(await createPgReviewActionStore(client).acceptAll("imp-a", member, ctxOf(ws)), 0);
    assert.deepEqual((await loadAcceptAllRecords(client, ws)).map((r) => r.importId), ["imp-b"]);
    const st = await asRole(pool, "ap_app", ws, (q) => q("SELECT import_ref, confidence_label, status FROM facts WHERE workspace_id = $1::uuid ORDER BY ord", [ws]));
    assert.deepEqual(st.rows.map((r) => r.status), ["confirmed", "confirmed", "proposed", "proposed"]);
  } finally {
    await pool.end();
  }
});

test("a possible duplicate can be merged (and stays merged after resolving again) or kept apart", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = await memberOf(pool, ws);
    const client = poolClient(pool);
    const resolver = createIdentityResolver({ store: createPgIdentityStore(client) });
    const items = [
      { id: "s1", name: "Asha Rao", organisation: "Lakshmi Schools", email: "asha@example.com" },
      { id: "s2", name: "Asha Rao", organisation: "Lakshmi Schools", phone: "+91 99999 01234" },
      { id: "s3", name: "Ravi Kumar", organisation: "Dhruv Books", email: "ravi@example.com" },
      { id: "s4", name: "Ravi Kumar", organisation: "Dhruv Books", phone: "+91 99999 05678" },
    ];
    await resolver.resolve(items, ctxOf(ws));
    const dupes = await loadDuplicateRecords(client, ws);
    assert.equal(dupes.length, 2);
    const [asha, ravi] = dupes.sort((x, y) => x.proposalId.localeCompare(y.proposalId));
    const store = createPgReviewActionStore(client);
    assert.equal(await store.merge(asha!.proposalId, member, ctxOf(ws)), "done");
    assert.equal(await store.rejectDuplicate(ravi!.proposalId, member, ctxOf(ws)), "done");
    assert.equal(await store.merge(ravi!.proposalId, member, ctxOf(ws)), "decided");
    assert.equal((await loadDuplicateRecords(client, ws)).length, 0);

    const again = await resolver.resolve(items, ctxOf(ws));
    assert.deepEqual(again.people.map((p) => p.sourceItemIds), [["s1", "s2"], ["s3"], ["s4"]]);
    assert.equal((await loadDuplicateRecords(client, ws)).length, 0, "the kept-apart proposal stays hidden after resolving again");
    const rows = await asRole(pool, "ap_app", ws, async (q) => ({
      merges: (await q("SELECT rule, status FROM merges WHERE workspace_id = $1::uuid", [ws])).rows,
      audit: (await q("SELECT action FROM audit_log WHERE workspace_id = $1::uuid ORDER BY created_at, id", [ws])).rows.map((r) => r.action),
    }));
    assert.deepEqual(rows.merges.map((m) => [m.rule, m.status]), [["reviewed", "applied"]]);
    assert.deepEqual(rows.audit, ["review.merge", "review.keep_apart"]);
  } finally {
    await pool.end();
  }
});

test("a read card keeps its photo until confirmed; confirm saves the fields, drops the photo and is audited", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = await memberOf(pool, ws);
    const client = poolClient(pool);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...randomBytes(16)]);
    const ids = await asRole(pool, "ap_app", ws, async (q) => {
      const event = (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Expo', 'expo') RETURNING id", [ws])).rows[0].id as string;
      const cap = async () =>
        (await q(
          "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, image, image_type) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, now(), 'hot', 'not_asked', $5, 'png') RETURNING id",
          [ws, event, randomUUID().replace(/-/g, ""), member, png],
        )).rows[0].id as string;
      return { event, read: await cap(), unreadable: await cap() };
    });
    const card: ExtractedCard = {
      cardId: ids.read, name: { value: "Priya Nair", confidence: 0.9, regionId: "r0", box: { x: 0, y: 0, width: 1, height: 0.2 } },
      title: null, organisation: null, phones: [], emails: [], website: null, address: null, other: [],
    };
    await asRole(pool, "ap_app", ws, async (q) => {
      const tx = { query: (sql: string, p?: unknown[]) => q(sql, p) };
      await finishCapture(tx, ws, ids.read, { status: "done", fields: { name: "Priya Nair" }, personId: null, simulated: true, card });
      await finishCapture(tx, ws, ids.unreadable, { status: "unreadable", fields: {}, personId: null, simulated: true });
    });
    assert.equal(await readCaptureImage(client, ws, ids.unreadable), null, "an unreadable card's photo is dropped at once");
    const kept = await readCaptureImage(client, ws, ids.read);
    assert.ok(kept!.bytes instanceof Uint8Array, "a photo kept in Postgres comes back as bytes");
    assert.deepEqual(Buffer.from(kept!.bytes as Uint8Array), png);
    assert.equal(kept!.type, "png");
    const row = await loadCaptureForReview(client, ws, ids.read);
    assert.deepEqual(row?.card, card);
    assert.equal(row?.hasImage, true);

    const other = await newWorkspace(pool);
    assert.equal(await loadCaptureForReview(client, other, ids.read), null, "another workspace cannot see it");
    assert.equal(await readCaptureImage(client, other, ids.read), null);

    assert.equal(await confirmCardReview(client, ctxOf(ws), ids.read, member, { name: "Priya R Nair" }, ["name:0"]), "done");
    assert.equal(await confirmCardReview(client, ctxOf(ws), ids.read, member, { name: "x" }, ["name:0"]), "reviewed");
    assert.equal(await readCaptureImage(client, ws, ids.read), null);
    const done = await loadCaptureForReview(client, ws, ids.read);
    assert.equal(done?.fields.name, "Priya R Nair");
    assert.equal(done?.card, null);
    assert.ok(done?.reviewedAt);
    const audit = await asRole(pool, "ap_app", ws, (q) => q("SELECT action, after FROM audit_log WHERE entity_id = $1", [ids.read]));
    assert.deepEqual(audit.rows.map((r) => r.action), ["capture.review_confirm"]);
    assert.ok(!JSON.stringify(audit.rows).includes("Priya"));
  } finally {
    await pool.end();
  }
});
