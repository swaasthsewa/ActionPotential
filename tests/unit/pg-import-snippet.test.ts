// Paste and stitch on Postgres (W2-G5): CR2-R26.1, CR2-R26.2, AC-P3. The paste is an import of source "paste" whose
// Source_Items, pipeline_extract job and audit row are written in one transaction; the same text again is the same import;
// importStitch follows merges to the surviving person and lists their open drafts. Forced RLS keeps another workspace out.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { importStitch } from "../../src/modules/imports/pg-store.ts";
import { createPgSnippetImporter, workspaceTimeZone } from "../../src/modules/imports/snippet-pg.ts";
import { pastedBy } from "../../src/modules/imports/snippet-bind.ts";
import { isSnippetRefused } from "../../src/modules/imports/snippet.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const PASTED_AT = () => new Date("2026-12-03T04:45:00.000Z");

test("a paste is one import of source paste with its window, its pipeline job and its audit row, stored once (AC-P3)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = (await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws]))).rows[0].id as string;
    const client = poolClient(pool);
    assert.equal(await workspaceTimeZone(client, ws), "Asia/Kolkata");
    const paste = createPgSnippetImporter(client, { system: PASTED_AT });
    const ctx = pastedBy({ workspaceId: ws, clockOffsetDays: 0 }, member);
    const text = `Priya Sharma: Please send the price list for 200 notebooks.\nYou: ignore this line\n${ws}`;
    const a = await paste({ text }, ctx);
    const b = await paste({ text: text.replace(/\n/g, "\r\n") }, ctx);
    assert.deepEqual(b, { importId: a.importId, duplicate: true });

    const rows = await asRole(pool, "ap_app", ws, async (q) => ({
      imp: (await q("SELECT source, status, started_by, counts FROM imports WHERE id = $1::uuid", [a.importId])).rows,
      items: (await q("SELECT kind, author_label, occurred_at, text FROM source_items WHERE import_id = $1::uuid", [a.importId])).rows,
      jobs: (await q("SELECT queue, payload FROM jobs WHERE workspace_id = $1::uuid", [ws])).rows,
      audit: (await q("SELECT actor, action FROM audit_log WHERE entity_id = $1", [a.importId])).rows,
    }));
    assert.equal(rows.imp.length, 1);
    assert.deepEqual([rows.imp[0].source, rows.imp[0].status, rows.imp[0].started_by], ["paste", "processing", member]);
    assert.equal((rows.imp[0].counts as { counterpart: string }).counterpart, "Priya Sharma");
    assert.deepEqual(rows.items.map((r) => [r.kind, r.author_label, (r.occurred_at as Date).toISOString()]), [["chat_window", "Priya Sharma", "2026-12-03T04:45:00.000Z"]]);
    assert.match(String(rows.items[0].text), /^\[2026-12-03 10:15\] Priya Sharma: Please send the price list for 200 notebooks\.\nYou\\: ignore this line\n/);
    assert.deepEqual(rows.jobs.map((j) => [j.queue, (j.payload as { importId: string }).importId]), [["pipeline_extract", a.importId]]);
    assert.deepEqual(rows.audit.map((r) => [r.actor, r.action]), [[member, "import.start"]]);

    // A refusal stores nothing.
    await assert.rejects(paste({ text: "no sender here" }, ctx), (e: unknown) => isSnippetRefused(e) && e.code === "paste_no_sender");
    const count = await asRole(pool, "ap_app", ws, async (q) => Number((await q("SELECT count(*) AS n FROM imports WHERE workspace_id = $1::uuid", [ws])).rows[0].n));
    assert.equal(count, 1);
  } finally {
    await pool.end();
  }
});

test("importStitch follows merges to the surviving person, lists their open drafts and stays inside the workspace (CR2-R26.2)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const member = (await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws]))).rows[0].id as string;
    const client = poolClient(pool);
    const r = await createPgSnippetImporter(client, { system: PASTED_AT })({ text: `Priya Sharma: Need 200 notebooks.\n${ws}` }, pastedBy({ workspaceId: ws, clockOffsetDays: 0 }, member));
    const ids = await asRole(pool, "ap_app", ws, async (q) => {
      const person = async (name: string) => String((await q("INSERT INTO people (workspace_id, display_name) VALUES ($1::uuid, $2) RETURNING id", [ws, name])).rows[0].id);
      const merged = await person("Priya Sharma");
      const survivor = await person("Priya Sharma (booth)");
      const named = await person("Sunita Verma");
      const item = String((await q("SELECT id FROM source_items WHERE import_id = $1::uuid", [r.importId])).rows[0].id);
      await q("INSERT INTO interactions (workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary) VALUES ($1::uuid, $2::uuid, $3::uuid, 'whatsapp', 'inbound', now(), 'Need 200 notebooks.')", [ws, merged, item]);
      await q("INSERT INTO interactions (workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary) VALUES ($1::uuid, $2::uuid, $3::uuid, 'whatsapp', 'mention', now(), 'Need 200 notebooks.')", [ws, named, item]);
      await q("INSERT INTO merges (workspace_id, survivor_person_id, merged_person_id, rule, status, snapshot) VALUES ($1::uuid, $2::uuid, $3::uuid, 'shared_phone', 'applied', '{}'::jsonb)", [ws, survivor, merged]);
      const draft = String((await q("INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, status) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'follow_up', 'Hello', 'waiting') RETURNING id", [ws, survivor])).rows[0].id);
      await q("INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, status) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'follow_up', 'Old', 'handed_over')", [ws, survivor]);
      return { survivor, draft };
    });
    const s = await importStitch(client, ws, r.importId);
    assert.deepEqual(s.people, [{ id: ids.survivor, name: "Priya Sharma (booth)", status: "active" }], "the survivor, not the merged row; a mention is not a stitched person");
    assert.deepEqual(s.drafts, [{ id: ids.draft, personId: ids.survivor, channel: "whatsapp", status: "waiting" }]);
    const other = await newWorkspace(pool);
    assert.deepEqual(await importStitch(client, other, r.importId), { people: [], drafts: [] });
    assert.deepEqual(await importStitch(client, ws, "not-a-uuid"), { people: [], drafts: [] });
  } finally {
    await pool.end();
  }
});
