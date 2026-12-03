// A chat whose other person is saved by name asks for their number inline, and the number unblocks the follow-up (W1-G2),
// and the import page checks again by itself while the import is in progress (W1-G3). CR2-R14.2, CR2-R14.3
// In-memory, with the Simulator and the real prompts. Synthetic names and the reserved +91 99999 0xxxx range.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerWhatsapp, startImport } from "../../src/modules/imports/index.ts";
import {
  CONTACT_ROUND,
  counterpartPhonePending,
  MANUAL_CONTACT_QUOTE,
  manualContactFact,
  manualContactKey,
  needsCounterpartPhone,
  parseContactPhone,
  SKIP_REASONS,
} from "../../src/modules/imports/conversation.ts";
import { pipelineJobKey, QUEUES } from "../../src/modules/extract/pipeline/index.ts";
import { identityUuid } from "../../src/modules/identity/pg-store.ts";
import { CONTACT_MESSAGES, contactAskView, isContactCode } from "../../src/views/import-flows.ts";
import { importResultView } from "../../src/views/import-result.ts";
import { importRowView, REFRESH_SECONDS, type ImportRecord } from "../../src/views/imports.ts";
import { callHandler, type ClaimedJob } from "../../src/platform/jobs/index.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { buildHarness, MEMBER } from "./import-fakes.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const CTX = { workspaceId: WS, clockOffsetDays: 0 };
const SAVED_NAME_CHAT = [
  "13/03/2024, 10:00 - Asha: Namaste, we need 20 chairs for Sunrise School",
  "13/03/2024, 10:05 - Ravi: Rs 40,000 for 20 chairs. I will send the revised quote by Friday",
  "14/03/2024, 09:00 - Asha: Okay, waiting",
].join("\n");
const skippedForPhone = { basis: { recorded: 0, skipped: { [SKIP_REASONS.noPhone]: 1 }, interactions: 3 }, counterpart: "Asha" };

test("a typed number is read as E.164, and anything else is refused with a fixed code", () => {
  assert.deepEqual(parseContactPhone("+91 99999 01234"), { ok: true, e164: "+919999901234" });
  assert.deepEqual(parseContactPhone("99999 01234"), { ok: true, e164: "+919999901234" });
  assert.deepEqual(parseContactPhone("099999-01234"), { ok: true, e164: "+919999901234" });
  assert.deepEqual(parseContactPhone(""), { ok: false, code: "empty" });
  assert.deepEqual(parseContactPhone("   "), { ok: false, code: "empty" });
  assert.deepEqual(parseContactPhone(null), { ok: false, code: "empty" });
  assert.deepEqual(parseContactPhone("asha@example.com"), { ok: false, code: "invalid" });
  assert.deepEqual(parseContactPhone("12345"), { ok: false, code: "invalid" });
  assert.deepEqual(parseContactPhone(`+91 99999 01234${" ".repeat(30)}`), { ok: false, code: "invalid" });
});

test("the number is asked only for a finished chat whose basis was skipped for want of one, and once", () => {
  assert.equal(needsCounterpartPhone(skippedForPhone), true);
  assert.equal(needsCounterpartPhone({ basis: { recorded: 1, skipped: {} } }), false);
  assert.equal(needsCounterpartPhone({ basis: { recorded: 0, skipped: { [SKIP_REASONS.noSigner]: 1 } } }), false);
  assert.equal(needsCounterpartPhone({}), false);
  assert.equal(needsCounterpartPhone({ ...skippedForPhone, contact: { kind: "phone", added: true } }), false);
  assert.equal(counterpartPhonePending({ ...skippedForPhone, contact: { kind: "phone", added: true } }), true);
  assert.equal(counterpartPhonePending({ basis: { recorded: 1, skipped: {} }, contact: { kind: "phone", added: true, ran: true } }), false);

  const ask = contactAskView("whatsapp", "done", skippedForPhone, "Asha");
  assert.equal(ask?.step, "ask");
  assert.equal(ask?.heading, "Add Asha's WhatsApp number");
  assert.match(ask!.sentence, /^Asha is saved by name in your phone, so the chat has no number for them\./);
  assert.equal(contactAskView("whatsapp", "processing", skippedForPhone, "Asha"), null);
  assert.equal(contactAskView("mbox", "done", skippedForPhone, "Asha"), null);
  assert.equal(contactAskView("whatsapp", "done", { ...skippedForPhone, contact: { added: true } }, "Asha")?.step, "pending");
  assert.equal(contactAskView("whatsapp", "done", { basis: { recorded: 1, skipped: {} }, contact: { added: true, ran: true } }, "Asha"), null);
  assert.equal(contactAskView("whatsapp", "done", skippedForPhone, null)?.heading, "Add the other person's WhatsApp number");

  const view = importResultView("whatsapp", "done", { ...skippedForPhone, messages: 3 }, []);
  assert.equal(view.contact?.step, "ask");
  assert.deepEqual(view.basis?.skipped, ["1 person: no phone number in the chat"]);
});

test("every contact code has fixed plain words", () => {
  for (const [code, words] of Object.entries(CONTACT_MESSAGES)) {
    assert.equal(isContactCode(code), true);
    assert.doesNotMatch(words, /!/);
    assert.ok(words.endsWith("."), code);
  }
  assert.equal(isContactCode("question"), false);
  assert.equal(isContactCode("__proto__"), false);
});

test("the added number reaches the person through identity resolution, records the WhatsApp basis and plans the follow-up", async () => {
  const h = await buildHarness({
    nextActionFacts: () => ({ status: "active", withdrawnAt: null, hasFollowUpBasis: true, awaitingMyReply: true, promiseDueDates: [], hotEventTimes: [], opportunity: null, saidNo: false, isMinor: false, lastRevivedAt: null }),
  });
  const s = await startImport(h.imports.store, WS, MEMBER, "whatsapp", new TextEncoder().encode(SAVED_NAME_CHAT));
  const id = s.ok ? s.id : "";
  await answerWhatsapp(h.imports.store, WS, id, MEMBER, { me: "Ravi" });
  const before = await h.run(id, CTX);
  assert.deepEqual(h.summaries.get(id)?.skipped, { [SKIP_REASONS.noPhone]: 1 });
  assert.deepEqual(before.ready, []);
  assert.equal(h.nextRows.size, 0);

  // What addCounterpartPhone writes: a confirmed, high phone Fact on the chat's first window.
  const first = h.imports.items.get(id)![0]!;
  const f = manualContactFact(id, first.uuid, "+919999901234");
  assert.deepEqual(f, { key: manualContactKey(id), kind: "phone", value: "+919999901234", quote: MANUAL_CONTACT_QUOTE, sourceId: first.id, confidence: "high" });
  await h.facts.save([{ id: identityUuid(WS, f.key).replace(/-/g, ""), workspaceId: WS, importId: id, kind: f.kind, value: f.value, quote: f.quote, sourceId: f.sourceId, confidence: f.confidence, simulated: false }]);

  // The round the store enqueues runs resolve, then the basis step.
  await h.pipeline.resolve(CTX);
  const after = await h.pipeline.finishImport(id, CTX);
  const [person] = (await h.identityStore.load(WS)).people.filter((p) => p.sourceItemIds.includes(first.id));
  assert.equal(person!.name, "Asha");
  assert.deepEqual(person!.phones, ["+919999901234"]);
  assert.deepEqual(after.ready, [{ personId: person!.id, channel: "whatsapp" }]);
  assert.deepEqual(h.summaries.get(id), { recorded: 1, skipped: {}, interactions: 3 });
  const receipts = await h.consent.store.receiptsForPerson(WS, identityUuid(WS, person!.id));
  assert.deepEqual(receipts.map((r) => [r.channel, r.method, r.evidenceRef]), [["whatsapp", "import_existing_conversation", `import:${id}`]]);
  assert.equal(h.nextRows.get(identityUuid(WS, person!.id))?.kind, "follow_up");
});

test("a later round of an import's steps gets job keys of its own, so it is not taken for the first run", async () => {
  assert.equal(pipelineJobKey(QUEUES.basis, "imp"), "pipeline_basis:imp");
  assert.equal(pipelineJobKey(QUEUES.basis, "imp", CONTACT_ROUND), "pipeline_basis:imp:contact");
  assert.equal(pipelineJobKey(QUEUES.basis, "imp", ""), "pipeline_basis:imp");
  const h = await buildHarness();
  const calls: unknown[][] = [];
  const tx = { query: async (...args: unknown[]) => (calls.push(args), { rows: [{ id: "j1" }] }) } as unknown as TxClient;
  const job = (payload: Record<string, unknown>): ClaimedJob => ({ id: "j0", workspaceId: WS, queue: QUEUES.resolve, payload, idempotencyKey: "k", attempts: 1, leaseToken: "t" });
  await callHandler(h.pipeline.handlers()[QUEUES.resolve], job({ importId: "imp", clockOffsetDays: 0, round: CONTACT_ROUND }), tx);
  await callHandler(h.pipeline.handlers()[QUEUES.resolve], job({ importId: "imp", clockOffsetDays: 0 }), tx);
  // Each run takes the review-identity lock (CR-02 W3-L2), then enqueues the next step.
  assert.equal(calls.filter((c) => String(c[0]).includes("pg_advisory_xact_lock")).length, 2);
  const params = calls.filter((c) => String(c[0]).startsWith("INSERT INTO jobs")).map((c) => c[1] as unknown[]);
  assert.deepEqual(params.map((p) => [p[1], JSON.parse(String(p[2])), p[3]]), [
    [QUEUES.basis, { importId: "imp", clockOffsetDays: 0, round: CONTACT_ROUND }, "pipeline_basis:imp:contact"],
    [QUEUES.basis, { importId: "imp", clockOffsetDays: 0 }, "pipeline_basis:imp"],
  ]);
});

const record = (status: string): ImportRecord => ({ id: "00000000-0000-4000-8000-000000000001", source: "whatsapp", status, counts: { total: 4, processed: 1 }, errors: [], createdAt: "2024-03-25T04:30:00.000Z" });

test("the import page refreshes every 3 seconds while the import is moving, and stops once it is done or failed", () => {
  assert.equal(REFRESH_SECONDS, 3);
  for (const s of ["pending", "processing", "running"]) assert.equal(importRowView(record(s)).refreshing, true, s);
  for (const s of ["needs_answer", "done", "complete", "failed", "error", "refused", "something_else"]) assert.equal(importRowView(record(s)).refreshing, false, s);
  assert.equal(importRowView(record("processing")).statusWord, "In progress");
});
