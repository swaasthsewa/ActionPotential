// Feature: action-potential, Property 3: Import idempotency (AC-P3, task 20.3). Validates AC-R29.7.
// A random valid WhatsApp or mailbox file is imported once through startImport and the answer, and the pipeline runs (extract,
// resolve, finishImport) with the Simulator; then the same file is imported again and the pipeline runs again. People,
// identities, facts, interactions and source items (and the receipts and open next actions) are the same after both.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied up to 0020, a role that may SET ROLE ap_app).
// Seed: FAST_CHECK_SEED; iterations: AP_PROPERTY_ITERATIONS (default 100, never fewer).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgImportWriteStore } from "../../src/modules/imports/pg-store.ts";
import { answerMailbox, answerWhatsapp, startImport, type ImportWriteStore } from "../../src/modules/imports/index.ts";
import { createPipeline } from "../../src/modules/extract/pipeline/index.ts";
import { createGateway } from "../../src/platform/ai-gateway/index.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { loadAllPurposes } from "../../src/live-gateway.ts";
import { buildJobDeps } from "../../src/job-deps.ts";
import { asRole, newWorkspace, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";
import { mulberry32 } from "./consent-fakes.ts";

const ITERATIONS = Math.max(100, Number(process.env.AP_PROPERTY_ITERATIONS) || 100);
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261220) >>> 0;
const MASTER_KEY = "test-master-key-not-a-secret-000000";
const ME = "Ravi";
const MY_ADDRESS = "ravi@shop.example.com";
const NAMES = ["Asha", "Meena Iyer", "Kiran", "+91 99999 01234", "+91 99999 05678"];
const ADDRESSES = ["asha@school.example.com", "meena@college.test", "kiran@example.com"];
const PHRASES = [
  "Namaste, we need 20 chairs for Sunrise School",
  "Rs 40,000 for 20 chairs",
  "I will send the revised quote by Friday",
  "Main kal tak sample set bhej dunga",
  "Not interested, thank you",
  "Budget approval is after April",
  "ok",
  "नमस्ते",
  "I will confirm by 20/03",
];

const pad = (n: number) => String(n).padStart(2, "0");

function chatFile(rnd: () => number): string {
  const int = (k: number) => Math.floor(rnd() * k);
  const other = NAMES[int(NAMES.length)];
  const n = 2 + int(30);
  const lines: string[] = [];
  for (let i = 0; i < n; i++) {
    // Day 13 or later, so the date order is never in doubt; the first two lines are one from each side.
    const who = i < 2 ? (i === 0 ? other : ME) : int(2) ? other : ME;
    lines.push(`${pad(13 + int(15))}/03/2024, ${pad(int(24))}:${pad(int(60))} - ${who}: ${PHRASES[int(PHRASES.length)]}`);
  }
  return lines.join("\n");
}

function mailFile(rnd: () => number): string {
  const int = (k: number) => Math.floor(rnd() * k);
  const n = 1 + int(8);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const mine = int(3) === 0;
    const from = mine ? `${ME} <${MY_ADDRESS}>` : `${NAMES[int(3)]} <${ADDRESSES[int(ADDRESSES.length)]}>`;
    const h = [`From: ${from}`, `To: ${mine ? ADDRESSES[0] : MY_ADDRESS}`, `Subject: ${int(3) === 0 ? "Re: " : ""}Topic ${int(3)}`, `Message-ID: <m${i}@x.example.com>`, `Date: Mon, ${1 + int(27)} Mar 2024 ${pad(int(24))}:00:00 +0000`];
    if (int(5) === 0) h.push("List-Unsubscribe: <mailto:u@example.com>");
    out.push(`From a@example.com Mon Mar 25 10:00:00 2024\n${h.join("\n")}\n\n${PHRASES[int(PHRASES.length)]}\n`);
  }
  return out.join("\n");
}

async function snapshot(pool: Pool, ws: string): Promise<Record<string, Row[]>> {
  return asRole(pool, "ap_app", ws, async (q) => ({
    people: (await q("SELECT id, display_name, status FROM people WHERE workspace_id = $1::uuid ORDER BY id", [ws])).rows,
    identities: (await q("SELECT person_id, kind, value_normalised FROM identities WHERE workspace_id = $1::uuid ORDER BY kind, value_normalised", [ws])).rows,
    // identity_person and identity_proposal rows are rewritten with new ids on each resolve, so facts compare by content.
    facts: (
      await q(
        "SELECT kind, value, quote, source_ref, import_ref, person_id, confidence_label, status FROM facts WHERE workspace_id = $1::uuid " +
          "ORDER BY kind, value::text, coalesce(quote, ''), coalesce(source_ref, ''), coalesce(person_id::text, '')",
        [ws],
      )
    ).rows,
    interactions: (await q("SELECT id, person_id, source_item_id, channel, direction, occurred_at, summary, clear_no FROM interactions WHERE workspace_id = $1::uuid ORDER BY id", [ws])).rows,
    sourceItems: (await q("SELECT id, import_id, kind, occurred_at, author_label, text FROM source_items WHERE workspace_id = $1::uuid ORDER BY id", [ws])).rows,
    imports: (await q("SELECT id, status, counts FROM imports WHERE workspace_id = $1::uuid ORDER BY id", [ws])).rows,
    receipts: (await q("SELECT person_id, purpose, channel, method, evidence_ref FROM consent_receipts WHERE workspace_id = $1::uuid ORDER BY person_id, channel", [ws])).rows,
    nextActions: (await q("SELECT person_id, kind, reason, due_on FROM next_actions WHERE workspace_id = $1::uuid AND status = 'open' ORDER BY person_id", [ws])).rows,
  }));
}

test(`Feature: action-potential, Property 3: Import idempotency (${ITERATIONS} iterations, seed ${seed})`, { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client: TxClient = createPgTx(pool as unknown as PgPool).client;
    const store: ImportWriteStore = createPgImportWriteStore(client);
    const gateway = createGateway({
      text: new SimulatorText(),
      purposes: await loadAllPurposes("prompts"),
      budget: { reserve: async () => true, adjust: async () => {} },
      dailyTokenBudget: 1e12,
      record: async () => {},
      clockMs: () => performance.now(),
    });
    const pipeline = createPipeline(buildJobDeps({ client, storage: () => undefined, gateway, masterKey: MASTER_KEY }).pipeline);
    let processed = 0;
    for (let i = 0; i < ITERATIONS; i++) {
      const rnd = mulberry32(seed + i);
      const whatsapp = rnd() < 0.5;
      const text = whatsapp ? chatFile(rnd) : mailFile(rnd);
      const bytes = new TextEncoder().encode(text);
      const ws = await newWorkspace(pool, "pg-import-idempotency");
      const member = String((await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws]))).rows[0].id);
      const ctx = { workspaceId: ws, clockOffsetDays: 0 };
      const importOnce = async (): Promise<{ id: string; duplicate: boolean; answered: boolean }> => {
        const s = await startImport(store, ws, member, whatsapp ? "whatsapp" : "mbox", bytes);
        assert.ok(s.ok, `seed ${seed + i}: ${s.ok ? "" : s.message}`);
        const a = whatsapp ? await answerWhatsapp(store, ws, s.id, member, { me: ME, dateOrder: "dayFirst" }) : await answerMailbox(store, ws, s.id, member, [MY_ADDRESS]);
        const status = String((await asRole(pool, "ap_app", ws, (q) => q("SELECT status FROM imports WHERE id = $1::uuid", [s.id]))).rows[0].status);
        if (status === "processing" || status === "done") {
          await pipeline.extract(s.id, ctx);
          await pipeline.resolve(ctx);
          await pipeline.finishImport(s.id, ctx);
        }
        return { id: s.id, duplicate: s.duplicate, answered: a.ok };
      };
      const first = await importOnce();
      assert.ok(!first.duplicate && first.answered, `seed ${seed + i}`);
      const once = await snapshot(pool, ws);
      if (once.sourceItems.length > 0) processed++;
      const second = await importOnce();
      assert.ok(second.duplicate && second.id === first.id && !second.answered, `seed ${seed + i}: the repeat is detected by content hash`);
      assert.deepEqual(await snapshot(pool, ws), once, `seed ${seed + i}: importing twice equals importing once`);
    }
    assert.ok(processed >= ITERATIONS / 2, `most files reached the pipeline (${processed})`);
  } finally {
    await pool.end();
  }
});
