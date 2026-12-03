// CR-01 task 44.1 (original task 42.1): Expo Mode at a college fair asks "Are you 18 or older?" and applies the Visitor_Form's
// rule to a minor. AC-R2.3, AC-R3.7a, AC-R38.2, AC-R38.6, AC-R38.8, CR1-R46.1. Pure checks of validateSync, syncCapture and
// processCapture over fakes; tests/unit/minors-pg.test.ts writes a minor's capture through Postgres.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CardReading } from "../../src/modules/cards/reader.ts";
import { MINOR_CAPTURE_WORDS, processCapture, simulatedCardRegions, syncCapture, validateSync, type CaptureStore, type ProcessDeps, type StoredCapture } from "../../src/modules/capture/index.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { createGateway, type Gateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { eventCapturesView } from "../../src/views/event-captures.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const EVENT = "22222222-2222-4222-8222-222222222222";
const NOW = "2026-12-01T10:00:00.000Z";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const input = (over: Record<string, unknown> = {}) => ({ clientCaptureId: "abcdef0123456789", eventId: EVENT, tag: "warm", agreement: "card_given", note: " wants hostel details ", capturedAt: "2026-12-01T09:59:00.000Z", image: PNG, ...over });

test("the age answer travels with the capture: yes, no or not asked; anything else is refused", () => {
  const v = (over: Record<string, unknown>) => validateSync(input(over), NOW);
  const yes = v({ adult: "yes" });
  assert.ok(yes.ok && yes.capture.adult === true && yes.capture.agreement === "card_given" && yes.capture.note === "wants hostel details");
  const unasked = v({});
  assert.ok(unasked.ok && unasked.capture.adult === null);
  assert.ok(v({ adult: "" }).ok);
  const maybe = v({ adult: "maybe" });
  assert.equal(maybe.ok ? "ok" : maybe.code, "invalid");
});

test("a minor's capture keeps no agreement and no note, and a guardian contact only for a minor (AC-R38.2, AC-R38.6)", () => {
  const no = validateSync(input({ adult: "no", guardianContact: " Kavita.Patel@Patel-Family.example.com " }), NOW);
  assert.ok(no.ok);
  if (!no.ok) return;
  assert.deepEqual([no.capture.adult, no.capture.agreement, no.capture.note, no.capture.guardianContact], [false, "not_asked", null, "kavita.patel@patel-family.example.com"]);
  const phone = validateSync(input({ adult: "no", guardianContact: "+91 99999 01055" }), NOW);
  assert.ok(phone.ok && phone.capture.guardianContact === "+919999901055");
  const bad = validateSync(input({ adult: "no", guardianContact: "ask her mum" }), NOW);
  assert.equal(bad.ok ? "ok" : bad.code, "guardian");
  for (const adult of ["yes", ""]) {
    const r = validateSync(input({ adult, guardianContact: "+91 99999 01055" }), NOW);
    assert.equal(r.ok ? "ok" : r.code, "invalid", `a guardian contact with adult=${adult || "unasked"}`);
  }
});

test("the store's refusal of a college fair capture without the age answer reaches the phone with the reason", async () => {
  const store: CaptureStore = { upsert: async (_ws, _m, c) => (c.adult === null ? { needsAge: true as const } : { id: "c1", created: true }) };
  const r = await syncCapture(store, WS, "m", input(), NOW);
  assert.deepEqual(r.ok ? null : [r.code, r.message], ["age", 'At a college fair every capture needs the answer to "Are you 18 or older?". Capture the card again and answer it.']);
  assert.deepEqual(await syncCapture(store, WS, "m", input({ adult: "no" }), NOW), { ok: true, id: "c1", duplicate: false });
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

async function fakes(stored: Partial<StoredCapture>, opts: { recordMinor?: boolean; regions?: ReturnType<typeof simulatedCardRegions> } = {}) {
  const calls = { people: 0, basis: 0, followUps: 0, minors: [] as Parameters<NonNullable<ProcessDeps["recordMinor"]>>[1][], finished: [] as Parameters<ProcessDeps["finish"]>[2][] };
  const regions = opts.regions ?? simulatedCardRegions(PNG);
  const deps: ProcessDeps = {
    gateway: await gateway(),
    load: async () => ({ id: "c1", workspaceId: WS, agreement: "not_asked", capturedBy: "member-1", capturedAt: NOW, image: PNG, status: "synced", noticeVersion: "n1-fair", eventName: "BrightFuture College Fair", eventId: EVENT, ...stored }),
    readCard: async (): Promise<CardReading> => ({ ok: true, regions, simulated: true, unreadable: regions.length === 0 }),
    followUp: async () => ((calls.followUps += 1), "drafted"),
    ensurePerson: async () => ((calls.people += 1), "adult-1"),
    recordBasis: async () => void (calls.basis += 1),
    finish: async (_ws, _id, r) => void calls.finished.push(r),
    ...(opts.recordMinor === false ? {} : { recordMinor: async (_ws: string, m: (typeof calls.minors)[number]) => (calls.minors.push(m), "minor-1") }),
  };
  return { deps, calls };
}

test("a minor's capture keeps only the name: no contact, organisation, basis, follow-up or photo, and the guardian request is made (AC-R38.6)", async () => {
  const { deps, calls } = await fakes({ adult: false, guardianContact: "kavita.patel@patel-family.example.com" });
  assert.equal(await processCapture(deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 }), "done");
  assert.deepEqual([calls.people, calls.basis, calls.followUps, calls.finished.length], [0, 0, 0, 0], "no adult path, and the outcome is stored with the minor");
  assert.equal(calls.minors.length, 1);
  const m = calls.minors[0]!;
  assert.ok(typeof m.name === "string" && m.name.length > 0);
  assert.deepEqual([m.captureId, m.eventId, m.contact], ["c1", EVENT, { kind: "email", value: "kavita.patel@patel-family.example.com" }]);
  assert.deepEqual(Object.keys(m.fields).sort(), ["guardian", "minor", "name"]);
  assert.equal(m.fields.guardian, MINOR_CAPTURE_WORDS.link);
});

test("without a guardian contact the minor is kept by name with the line that says how to make the link", async () => {
  const { deps, calls } = await fakes({ adult: false, guardianContact: null });
  await processCapture(deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 });
  assert.deepEqual([calls.minors[0]?.contact, calls.minors[0]?.fields.guardian], [null, MINOR_CAPTURE_WORDS.no_contact]);
});

test("a minor is never turned into a person without the minor writer", async () => {
  const noWriter = await fakes({ adult: false }, { recordMinor: false });
  await processCapture(noWriter.deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 });
  assert.equal(noWriter.calls.people, 0);
  assert.deepEqual(noWriter.calls.finished.map((f) => [f.status, f.personId, f.card ?? null, f.fields]), [["done", null, null, { minor: true }]]);
});

test("an adult at a college fair, or a capture elsewhere, takes the usual path", async () => {
  for (const adult of [true, null, undefined]) {
    const { deps, calls } = await fakes({ adult, agreement: "card_given" });
    await processCapture(deps, WS, "c1", { workspaceId: WS, clockOffsetDays: 0 });
    // The simulated card has a phone and an email: one basis per channel (CR2-R12.5).
    assert.deepEqual([calls.people, calls.basis, calls.minors.length], [1, 2, 0], String(adult));
  }
});

test("the event's capture list shows a minor's capture by name with the line that points to the guardian link (AC-R12.9)", () => {
  const v = eventCapturesView([
    { id: "c1", tag: "warm", agreement: "not_asked", note: null, status: "done", fields: { name: "Ishaan Rao", minor: true, guardian: MINOR_CAPTURE_WORDS.link }, simulated: true, capturedAt: NOW, personId: "33333333-3333-4333-8333-333333333333" },
  ]);
  assert.deepEqual(v.rows[0]?.lines, [MINOR_CAPTURE_WORDS.link]);
  assert.equal(v.rows[0]?.title, "Ishaan Rao");
});
