// Chat import performance (task 19.4): a 1,000-message chat in Sandbox_Mode (the Simulator through the Gateway with the real
// prompts) is ready for review within 60 seconds of processing. The pipeline steps run in-process on in-memory stores, so this
// measures the app's own work (parse, windows, extraction checks, identity, follow-through, basis check), not a database.
// AC-R5.11, AC-R46.12, AC-R5.9
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerWhatsapp, startImport, WINDOW_OVERLAP, WINDOW_SIZE } from "../../src/modules/imports/index.ts";
import { buildHarness, MEMBER } from "./import-fakes.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const CTX = { workspaceId: WS, clockOffsetDays: 0 };
export const LIMIT_MS = 60_000;
const COUNTERPART = "+91 99999 04321";

const PHRASES = [
  "Namaste, we need 40 desks for Sunrise School",
  "Rs 1,20,000 for 40 desks",
  "I will send the revised quote by Friday",
  "Main kal tak sample set bhej dunga",
  "Budget approval is after April",
  "Okay, please share the catalogue",
  "Can you deliver next month?",
  "Meri colleague Sunita Verma will call you",
];

/** A two-person chat of `n` text messages, one every 7 minutes from 1 March 2024 (dates read day first). */
export function bigChat(n: number): string {
  const lines: string[] = [];
  const start = Date.UTC(2024, 2, 1, 9, 0);
  for (let i = 0; i < n; i++) {
    const d = new Date(start + i * 7 * 60_000);
    const day = `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
    const time = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
    lines.push(`${day}, ${time} - ${i % 2 === 0 ? COUNTERPART : "Ravi"}: ${PHRASES[i % PHRASES.length]} (${i})`);
  }
  return lines.join("\n");
}

test(`a 1,000-message chat is ready for review within ${LIMIT_MS / 1000} seconds in Sandbox_Mode (AC-R5.11)`, async () => {
  const h = await buildHarness();
  const t0 = performance.now();
  const s = await startImport(h.imports.store, WS, MEMBER, "whatsapp", new TextEncoder().encode(bigChat(1000)));
  assert.ok(s.ok);
  const id = s.ok ? s.id : "";
  assert.deepEqual(await answerWhatsapp(h.imports.store, WS, id, MEMBER, { me: "Ravi", dateOrder: "dayFirst" }), { ok: true, status: "processing" });
  const out = await h.run(id, CTX);
  const ms = performance.now() - t0;

  const windows = h.imports.items.get(id) ?? [];
  assert.equal(windows.length, Math.ceil((1000 - WINDOW_SIZE) / (WINDOW_SIZE - WINDOW_OVERLAP)) + 1, "windows of 150 with 20 overlap");
  assert.ok(h.facts.all().length > 0, "facts are waiting for review");
  const rows = [...h.interactions.values()];
  assert.equal(rows.filter((r) => r.direction !== "mention").length, 1000, "every message is one interaction");
  // Sunita Verma is named in every eighth message: one Timeline row per such message, on one person across the windows.
  const mentions = rows.filter((r) => r.direction === "mention");
  assert.equal(mentions.length, 125);
  assert.equal(new Set(mentions.map((r) => r.personId)).size, 1);
  assert.equal(h.summaries.get(id)?.recorded, 1, "the unsaved number joined every window into one person with a Basis");
  assert.equal(out.ready.length, 1);
  assert.ok(ms < LIMIT_MS, `took ${Math.round(ms)} ms`);
});
