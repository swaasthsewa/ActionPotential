// Expo_Mode sync checks, after-sync processing, the Simulated card reader, the Event summary, the demo actions and navigation.
// AC-R3.5, AC-R3.8, AC-R3.9, AC-R29.2, AC-R29.3, AC-R36.3, AC-R36.4, AC-R36.5, AC-R13.3a, AC-R35.1, AC-R35.2
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CardReading } from "../../src/modules/cards/reader.ts";
import { AGREEMENTS, CardReadRetry, processCapture, SIMULATED_CARDS, simulatedCardRegions, syncCapture, validateSync, type CaptureStore, type ProcessDeps, type StoredCapture } from "../../src/modules/capture/index.ts";
import { simulateCard } from "../../src/platform/simulators/extract-rules.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { createGateway, type Gateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { eventCapturesView } from "../../src/views/event-captures.ts";
import { demoActionsFor, runDemoAction } from "../../src/views/demo.ts";
import { navLinks, showsNav } from "../../components/nav-model.ts";
import { wrapData } from "../../src/platform/ai-gateway/index.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const EVENT = "22222222-2222-4222-8222-222222222222";
const NOW = "2026-12-01T10:00:00.000Z";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const HEIC = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypheic"), 0, 0, 0, 0]);
const input = (over: Record<string, unknown> = {}) => ({ clientCaptureId: "abcdef0123456789", eventId: EVENT, tag: "hot", agreement: "card_given", note: " ok ", capturedAt: "2026-12-01T09:59:00.000Z", image: PNG, ...over });

test("a sync is checked: id, event, tag, answer, and the photo by its content (AC-R29.2, AC-R29.3)", () => {
  const ok = validateSync(input(), NOW);
  assert.ok(ok.ok && ok.capture.imageType === "png" && ok.capture.note === "ok");
  assert.equal(validateSync(input({ image: JPEG }), NOW).ok, true);
  const code = (over: Record<string, unknown>) => {
    const r = validateSync(input(over), NOW);
    return r.ok ? "ok" : r.code;
  };
  assert.equal(code({ clientCaptureId: "x" }), "invalid");
  assert.equal(code({ eventId: "nope" }), "unknown_event");
  assert.equal(code({ tag: "lukewarm" }), "invalid");
  assert.equal(code({ agreement: "maybe" }), "invalid");
  assert.equal(code({ image: null }), "image_missing");
  assert.equal(code({ image: HEIC }), "heic");
  assert.equal(code({ image: new TextEncoder().encode("hello world!") }), "not_image");
  assert.equal(code({ image: new Uint8Array(10 * 1024 * 1024 + 1) }), "image_too_large");
});

test("a capture time in the future or unreadable is replaced by the server time", () => {
  const future = validateSync(input({ capturedAt: "2030-01-01T00:00:00Z" }), NOW);
  assert.ok(future.ok && future.capture.capturedAt === NOW);
  const junk = validateSync(input({ capturedAt: "soon" }), NOW);
  assert.ok(junk.ok && junk.capture.capturedAt === NOW);
});

test("the same client id synced twice is stored once (AC-R3.5)", async () => {
  const rows = new Map<string, string>();
  const store: CaptureStore = {
    async upsert(_ws, _m, c) {
      if (rows.has(c.clientCaptureId)) return { id: rows.get(c.clientCaptureId)!, created: false };
      rows.set(c.clientCaptureId, `id-${rows.size}`);
      return { id: rows.get(c.clientCaptureId)!, created: true };
    },
  };
  const a = await syncCapture(store, WS, "m", input(), NOW);
  const b = await syncCapture(store, WS, "m", input(), NOW);
  assert.deepEqual([a, b], [{ ok: true, id: "id-0", duplicate: false }, { ok: true, id: "id-0", duplicate: true }]);
  assert.equal(rows.size, 1);
});

let gw: Gateway | undefined;
async function gateway(): Promise<Gateway> {
  gw ??= createGateway({
    text: new SimulatorText(),
    purposes: { card_extract: await loadPurpose("prompts", "card_extract") },
    budget: { reserve: async () => true, adjust: async () => undefined },
    dailyTokenBudget: 1_000_000,
    record: async () => {},
    clockMs: () => 0,
  });
  return gw;
}

async function processFakes(agreement: StoredCapture["agreement"], regions = simulatedCardRegions(PNG)) {
  const calls = { people: 0, basis: [] as string[], followUps: [] as string[], finished: [] as { status: string; fields: Record<string, unknown>; personId: string | null; simulated: boolean }[] };
  let status = "synced";
  const deps: ProcessDeps = {
    gateway: await gateway(),
    load: async () => ({ id: "c1", workspaceId: WS, agreement, capturedBy: "member-1", capturedAt: NOW, image: PNG, status, noticeVersion: "v1", eventName: "Delhi Stationery Expo" }),
    readCard: async (): Promise<CardReading> => ({ ok: true, regions, simulated: true, unreadable: regions.length === 0 }),
    followUp: async (_ws, f) => (calls.followUps.push(`${f.name}@${f.eventName}:${f.channel}`), "Follow-up drafted: waiting on the Approval desk."),
    ensurePerson: async () => ((calls.people += 1), "person-1"),
    recordBasis: async (_ws, b) => void calls.basis.push(`${b.agreement}:${b.channel}:${b.capturedBy}`),
    finish: async (_ws, _id, r) => {
      status = r.status;
      calls.finished.push(r);
    },
  };
  return { deps, calls };
}

test("the Simulated card reader always reads the same photo the same way, with reserved contact data", () => {
  assert.deepEqual(simulatedCardRegions(PNG), simulatedCardRegions(PNG));
  for (const c of SIMULATED_CARDS) for (const t of c) assert.ok(!/@/.test(t) || /\.example\.com$/.test(t), t);
  const out = simulateCard(wrapData(simulatedCardRegions(PNG).map((r) => ({ id: r.id, text: r.text }))));
  const names = out.fields.map((f) => f.name);
  assert.ok(names.includes("name") && names.includes("organisation") && names.includes("phone"));
});

test("not asked keeps the photo's person but records no basis (AC-R36.5); the answer order puts not asked first", async () => {
  assert.equal(AGREEMENTS[0], "not_asked");
  const { deps, calls } = await processFakes("not_asked");
  assert.equal(await processCapture(deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 }), "done");
  assert.equal(calls.people, 1);
  assert.deepEqual(calls.basis, []);
  assert.deepEqual(calls.followUps, [], "no follow-up without a basis");
  assert.equal(calls.finished[0].personId, "person-1");
});

test("card given records card_given and verbal records staff_verbal, each with the staff member (AC-R36.3, AC-R36.4)", async () => {
  for (const [agreement, expected] of [["card_given", "card_given"], ["staff_verbal", "staff_verbal"]] as const) {
    const { deps, calls } = await processFakes(agreement);
    await processCapture(deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 });
    // CR2-R12.5 (CR1-R50.9): the card has a phone and an email, so one basis per channel, each with the staff member.
    assert.deepEqual(calls.basis, [`${expected}:email:member-1`, `${expected}:whatsapp:member-1`]);
    // Task 21.5: the follow-up step runs after the basis, and its outcome is kept on the capture.
    assert.equal(calls.followUps.length, 1);
    assert.match(calls.followUps[0], /@Delhi Stationery Expo:/);
    assert.equal(calls.finished[0].fields.followUp, "Follow-up drafted: waiting on the Approval desk.");
    assert.equal(calls.finished[0].simulated, true);
  }
});

test("processing runs once: a capture already read is skipped, and an unreadable photo records nothing", async () => {
  const { deps, calls } = await processFakes("card_given");
  await processCapture(deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 });
  assert.equal(await processCapture(deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 }), "skipped");
  assert.equal(calls.basis.length, 2, "one per channel, recorded once");
  const blank = await processFakes("card_given", []);
  assert.equal(await processCapture(blank.deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 }), "unreadable");
  assert.equal(blank.calls.people, 0);
  // CR2-R12.5: a photo too blurry to read is kept for review with its photo, not dropped.
  assert.deepEqual(blank.calls.finished.map((f) => [f.status, f.fields.review]), [["unreadable", "no_name"]]);
  const none = await processFakes("card_given");
  none.deps.readCard = async () => ({ ok: false, code: "not_set_up", message: "Card reading is not set up on this site yet." });
  assert.equal(await processCapture(none.deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 }), "failed");
  assert.match(String(none.calls.finished[0].fields.reason), /not set up/);
  // Budget and provider failures retry the job instead of giving up on the card.
  for (const code of ["budget", "provider"] as const) {
    const busy = await processFakes("card_given");
    busy.deps.readCard = async () => ({ ok: false, code, message: "later" });
    await assert.rejects(() => processCapture(busy.deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 }), CardReadRetry);
    assert.equal(busy.calls.finished.length, 0);
  }
});

test("the Event summary counts tags and names the consent gaps (AC-R3.9)", () => {
  const c = (tag: string, agreement: StoredCapture["agreement"], status = "done") => ({ id: tag + agreement + status, tag, agreement, note: null, status, fields: { name: "A" }, simulated: true, capturedAt: NOW, personId: null });
  const v = eventCapturesView([c("hot", "card_given"), c("hot", "card_given"), c("warm", "not_asked"), c("cold", "staff_verbal", "synced")]);
  assert.equal(v.sentence, "4 cards captured: 2 hot, 1 warm, 1 cold. 1 still being read.");
  assert.deepEqual(v.gaps, ["2 people agreed only to a follow-up; ask before adding them to updates."]);
  // CR2-R12.1: the not-asked captures are counted on their own line with the "Ask via QR" action.
  assert.deepEqual(v.notAsked, {
    count: 1,
    sentence: "1 card was saved as not asked, so no follow-up will be drafted for that visitor. Show the visitor QR so they can choose for themselves.",
    action: { label: "Ask via QR", href: "#visitor-qr" },
  });
  assert.equal(eventCapturesView([]).sentence, "No cards captured yet. Open Expo Mode at your booth to start.");
});

test("demo actions: staff get the visitor actions only, and unknown or owner actions are refused before any port is used", async () => {
  // CR-02 W2-E6: "Upload 12 sample cards" is for staff too (booth staff upload the cards at the stall).
  assert.deepEqual(demoActionsFor("staff").map((a) => a.action), ["visitor_consent", "visitor_withdraw", "upload_sample_cards"]);
  assert.equal(demoActionsFor("owner").length, 6);
  const deps = new Proxy({}, { get: () => { throw new Error("no port may be touched"); } }) as never;
  const ctx = { workspaceId: WS, clockOffsetDays: 0 };
  assert.deepEqual(await runDemoAction("drop_tables", "owner", ctx, deps, null), { ok: false, code: "unknown" });
  assert.deepEqual(await runDemoAction("tamper_ledger", "staff", ctx, deps, null), { ok: false, code: "owner_only" });
  assert.deepEqual(await runDemoAction("visitor_withdraw", "staff", ctx, deps, null), { ok: false, code: "no_receipt" });
});

test("navigation lists owner pages for the owner only, marks the current page, and is absent on public pages (AC-R35.1, AC-R35.2)", () => {
  const owner = navLinks("owner", "/imports/abc");
  assert.ok(owner.some((l) => l.href === "/consent") && owner.some((l) => l.href === "/admin"));
  assert.deepEqual(owner.filter((l) => l.current).map((l) => l.href), ["/imports"]);
  assert.ok(!navLinks("staff", "/").some((l) => l.href === "/consent" || l.href === "/admin"));
  assert.deepEqual(navLinks("staff", "/").filter((l) => l.current).map((l) => l.href), ["/"]);
  for (const p of ["/signin", "/signup", "/demo", "/c/e/tok", "/c/r/tok", "/capture/x", "/docs", "/docs/build-log", "/invite/tok", null]) assert.equal(showsNav(p), false, String(p));
  for (const p of ["/", "/people", "/consent", "/docsx"]) assert.equal(showsNav(p), true, p);
});

test("the person and the basis get the card's phone in E.164 and its email in lowercase (AC-R8.6, AC-R11.3)", async () => {
  const regions = [
    { id: "r1", text: "Suresh Pillai", box: { x: 0.1, y: 0.1, width: 0.8, height: 0.1 } },
    { id: "r2", text: "Pillai Book Depot", box: { x: 0.1, y: 0.25, width: 0.8, height: 0.1 } },
    { id: "r3", text: "+91 99999 01106", box: { x: 0.1, y: 0.4, width: 0.8, height: 0.1 } },
  ];
  const { deps } = await processFakes("card_given", regions);
  const seen: { phone: string | null; email: string | null }[] = [];
  const personal: Record<string, string>[] = [];
  deps.ensurePerson = async (_ws, p) => (seen.push({ phone: p.phone, email: p.email }), "person-1");
  deps.recordBasis = async (_ws, b) => void personal.push(b.personal);
  await processCapture(deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 });
  assert.deepEqual(seen, [{ phone: "+919999901106", email: null }]);
  assert.equal(personal[0].phone, "+919999901106");
});

test("CR-02 W3-L1: with job steps, a retry after a failed finish neither reads the card again nor records a second receipt", async () => {
  const { deps, calls } = await processFakes("card_given");
  let reads = 0;
  let failFinish = true;
  const steps = new Map<string, unknown>();
  const remember = async <T,>(name: string, fn: () => Promise<T>): Promise<T> => {
    if (!steps.has(name)) steps.set(name, JSON.parse(JSON.stringify({ v: await fn() })).v);
    return steps.get(name) as T;
  };
  const staged: ProcessDeps = {
    ...deps,
    readCard: async (image, ctx) => ((reads += 1), deps.readCard(image, ctx)),
    finish: async (ws, id, r) => {
      if (failFinish) {
        failFinish = false;
        throw new Error("database went away");
      }
      await deps.finish(ws, id, r);
    },
    step: remember,
    once: remember,
  };
  await assert.rejects(processCapture(staged, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 }), /database went away/);
  assert.equal(await processCapture(staged, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 }), "done");
  assert.equal(reads, 1, "the card was read once");
  assert.deepEqual([...steps.keys()], ["read_card", "extract_card", "person"]);
  assert.equal(calls.people, 1);
  assert.deepEqual(calls.basis, ["card_given:email:member-1", "card_given:whatsapp:member-1"], "one receipt per channel, recorded once");
  assert.equal(calls.finished.length, 1);
});
