// CR-02 W3-E11 (CR2-R43.1; original task 51): two-sided and Indian-language cards. The Latin transliteration of Devanagari and
// Tamil names (fixed rules, never the model), the search match on it, the side of each region, the merge rule for front and
// back, the photo layout the phone sends, card_extract over a two-sided card through the Gateway, the capture job's use of
// fields.sides, the sync's `sides`, the review's view of both sides and the confirmed card's Latin name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hasIndicName, latinName, looseKey, matchesTransliteration, scriptOf, toLatin } from "../../src/modules/cards/script.ts";
import { mergeSides, sideOf, splitRegions, stitchLayout, TWO_SIDED_SPLIT, MAX_SIDE_PIXELS } from "../../src/modules/cards/sides.ts";
import { extractCard, type CardField, type CardRegion, type ExtractedCard } from "../../src/modules/cards/index.ts";
import { createGateway, type Gateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { cardFields, processCapture, validateSync, type ProcessDeps, type StoredCapture } from "../../src/modules/capture/index.ts";
import { captureReviewPage, parseCardCorrections, TWO_SIDED_WORDS, type CaptureReviewInput } from "../../src/views/card-review.ts";
import { BACK_WORDS, offersBack } from "../../src/views/expo-sides.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const ctx = { workspaceId: WS, clockOffsetDays: 0 };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

// ---------- transliteration ----------

test("Devanagari names get a Latin form by fixed rules: inherent vowel, schwa dropping, nukta, anusvara and conjuncts", () => {
  const cases: [string, string][] = [
    ["रवि कुमार", "Ravi Kumar"],
    ["सुनीता शर्मा", "Sunita Sharma"],
    ["कमला", "Kamla"],
    ["नमस्ते", "Namaste"],
    ["अमरनाथ", "Amarnath"],
    ["भारत", "Bharat"],
    ["लक्ष्मी", "Lakshmi"],
    ["संपत", "Sampat"],
    ["मुकेश अंबानी", "Mukesh Ambani"],
    ["गुप्ता", "Gupta"],
    ["अमित", "Amit"],
    ["प्रकाश", "Prakash"],
    ["अर्जुन", "Arjun"],
    ["ज़ैद", "Zaid"],
    ["श्री राम", "Shri Ram"],
  ];
  for (const [name, latin] of cases) assert.equal(latinName(name), latin, name);
  // The precomposed nukta letter and the letter with the nukta sign read alike.
  assert.equal(latinName("\u095B\u0948\u0926"), "Zaid");
});

test("Tamil names get a Latin form by fixed rules: no vowel dropping, plosives by position, ற்ற and ழ", () => {
  const cases: [string, string][] = [
    ["முருகன்", "Murukan"],
    ["பாண்டியன்", "Pandiyan"],
    ["அம்பிகா", "Ambika"],
    ["கார்த்திக்", "Karthik"],
    ["வெற்றி", "Vetri"],
    ["தங்கம்", "Thangam"],
    ["அஞ்சலி", "Anjali"],
    ["செல்வி", "Selvi"],
    ["ஆனந்த்", "Anand"],
    ["பச்சை", "Pachai"],
    ["அழகு", "Azhaku"],
    ["லட்சுமி", "Latchumi"],
    ["ஒன்று", "Ondru"],
    ["சுரேஷ்", "Suresh"],
  ];
  for (const [name, latin] of cases) assert.equal(latinName(name), latin, name);
  // A vowel sign written in two parts (decomposed) reads as the one sign.
  assert.equal(latinName("\u0B9A\u0BC6\u0BBE\u0BB2\u0BCD"), latinName("\u0B9A\u0BCA\u0BB2\u0BCD"));
});

test("a Latin name has no transliteration; other text is kept; digits and the danda are read", () => {
  assert.equal(latinName("Priya Nair"), null);
  assert.equal(latinName(""), null);
  assert.equal(latinName(null), null);
  assert.equal(toLatin("Dr. रवि कुमार (Pune)"), "Dr. Ravi Kumar (Pune)");
  assert.equal(toLatin("फ़ोन ९८७"), "Fon 987");
  assert.equal(toLatin("नमस्ते।"), "Namaste.");
  assert.equal(toLatin("ரவி\u200Dகுமார்"), "Ravikumar", "a joiner inside a word carries no sound");
  assert.equal(toLatin("रविமுருகன்"), "RaviMurukan", "a change of script starts a new word");
  assert.deepEqual(["रवि", "முருகன்", "Ravi", "Иван", "123"].map(scriptOf), ["devanagari", "tamil", "latin", "other", "latin"]);
  assert.equal(hasIndicName("Ravi रवि"), true);
  assert.equal(hasIndicName("Ravi"), false);
});

test("search finds a Devanagari or Tamil name by its Latin form, by common spellings, and in its own script; a Latin name is never matched here", () => {
  assert.equal(matchesTransliteration("रवि कुमार", "ravi"), true);
  assert.equal(matchesTransliteration("रवि कुमार", "Kumar"), true);
  assert.equal(matchesTransliteration("रवि कुमार", "ravee"), true);
  assert.equal(matchesTransliteration("सुनीता शर्मा", "suneeta"), true);
  assert.equal(matchesTransliteration("सुनीता शर्मा", "sunitha"), true);
  assert.equal(matchesTransliteration("முருகன்", "Murugan"), true, "Tamil writes k and g alike");
  assert.equal(matchesTransliteration("கீதா", "geetha"), true);
  assert.equal(matchesTransliteration("रवि कुमार", "कुमार"), true);
  assert.equal(matchesTransliteration("रवि कुमार", "priya"), false);
  assert.equal(matchesTransliteration("रवि कुमार", "  "), false);
  assert.equal(matchesTransliteration("Priya Nair", "priya"), false, "Latin names keep the existing search");
  assert.equal(looseKey("Suneetha  Sharma"), "sunita sharma");
});

// ---------- sides ----------

const box = (y: number, h = 0.1) => ({ x: 0.1, y, width: 0.8, height: h });
const f = (value: string, regionId: string, confidence = 0.9, y = 0.1): CardField => ({ value, confidence, regionId, box: box(y) });
const empty = (cardId = "c1"): ExtractedCard => ({ cardId, name: null, title: null, organisation: null, phones: [], emails: [], website: null, address: null, other: [] });

test("a region's side is the half its centre is in", () => {
  assert.equal(TWO_SIDED_SPLIT, 0.5);
  assert.equal(sideOf(box(0.1)), "front");
  assert.equal(sideOf(box(0.42, 0.1)), "front", "centre 0.47");
  assert.equal(sideOf(box(0.46, 0.1)), "back", "centre 0.51");
  assert.equal(sideOf(box(0.9)), "back");
  assert.equal(sideOf({ x: 0, y: Number.NaN, width: 1, height: 0.1 }), "front");
  const regions: CardRegion[] = [{ id: "a", text: "A", box: box(0.1) }, { id: "b", text: "B", box: box(0.7) }];
  assert.deepEqual(splitRegions(regions), { front: [regions[0]], back: [regions[1]] });
});

test("merge rule: phones and emails from both sides once each with the higher confidence; front wins a conflict and the back's value is set aside", () => {
  const front: ExtractedCard = { ...empty(), name: f("Ravi Kumar", "r1"), title: f("Sales Manager", "r2"), phones: [f("+91 99999 01107", "r3", 0.8)], other: [{ text: "Since 1998", regionId: "r8", box: box(0.3) }] };
  const back: ExtractedCard = {
    ...empty(),
    title: f("Head of Sales", "r5", 0.95, 0.6),
    phones: [f("099999 01107", "r7", 0.92, 0.8), f("+91 99999 01109", "r9", 0.7, 0.85)],
    emails: [f("Ravi@Sharda.example.com", "r6", 0.95, 0.7)],
    website: f("sharda.example.com", "r10", 0.9, 0.9),
    other: [{ text: "Branches in Pune", regionId: "r11", box: box(0.95, 0.02) }],
  };
  const m = mergeSides("c1", front, back);
  assert.equal(m.sides, 2);
  assert.deepEqual([m.name?.value, m.name?.side], ["Ravi Kumar", "front"], "only the front had a name");
  assert.deepEqual([m.title?.value, m.title?.side], ["Sales Manager", "front"], "the front wins a conflict");
  assert.deepEqual(m.setAside, [{ name: "title", value: "Head of Sales", side: "back", regionId: "r5", box: box(0.6) }]);
  assert.deepEqual(m.phones.map((p) => [p.value, p.side, p.confidence]), [["099999 01107", "back", 0.92], ["+91 99999 01109", "back", 0.7]], "the same number once, with the higher confidence");
  assert.deepEqual(m.emails.map((e) => [e.value, e.side]), [["Ravi@Sharda.example.com", "back"]]);
  assert.deepEqual([m.website?.value, m.website?.side], ["sharda.example.com", "back"]);
  assert.deepEqual(m.other.map((o) => [o.text, o.side]), [["Since 1998", "front"], ["Branches in Pune", "back"]]);
  assert.equal(m.nameLatin, null, "a Latin name needs no Latin form");
});

test("merge rule: the same value on both sides is one field; a name in two scripts keeps the Devanagari or Tamil one with the printed Latin one as its Latin form", () => {
  const same = mergeSides("c1", { ...empty(), organisation: f("Sharda Stationers", "r1", 0.7) }, { ...empty(), organisation: f("SHARDA  STATIONERS", "r2", 0.9, 0.6) });
  assert.deepEqual([same.organisation?.value, same.organisation?.side, same.setAside], ["SHARDA  STATIONERS", "back", undefined]);
  const bilingual = mergeSides("c1", { ...empty(), name: f("Ravi  Kumar", "r1") }, { ...empty(), name: f("रवि कुमार", "r4", 0.8, 0.6) });
  assert.deepEqual([bilingual.name?.value, bilingual.name?.side, bilingual.nameLatin, bilingual.setAside], ["रवि कुमार", "back", "Ravi Kumar", undefined]);
  const tamilFront = mergeSides("c1", { ...empty(), name: f("செல்வி முருகன்", "r1") }, { ...empty(), name: f("Selvi Murugan", "r4", 0.9, 0.6) });
  assert.deepEqual([tamilFront.name?.value, tamilFront.nameLatin], ["செல்வி முருகன்", "Selvi Murugan"]);
  // Two different Indian-script names: the front wins and the App transliterates it.
  const twoIndic = mergeSides("c1", { ...empty(), name: f("रवि कुमार", "r1") }, { ...empty(), name: f("सुनीता शर्मा", "r4", 0.9, 0.6) });
  assert.deepEqual([twoIndic.name?.value, twoIndic.nameLatin, twoIndic.setAside?.map((a) => a.value)], ["रवि कुमार", "Ravi Kumar", ["सुनीता शर्मा"]]);
  // Only the back had a name in Devanagari: kept as written with the App's transliteration.
  const backOnly = mergeSides("c1", empty(), { ...empty(), name: f("कमला", "r4", 0.9, 0.6) });
  assert.deepEqual([backOnly.name?.value, backOnly.name?.side, backOnly.nameLatin], ["कमला", "back", "Kamla"]);
});

test("the phone's photo: two slots of one size, front above and back below, each side centred without changing shape", () => {
  const l = stitchLayout({ width: 4000, height: 3000 }, { width: 3000, height: 2000 });
  assert.equal(l.width, MAX_SIDE_PIXELS);
  assert.equal(l.height % 2, 0);
  const slot = l.height / 2;
  assert.equal(slot, 1200);
  assert.deepEqual(l.front, { x: 0, y: 0, width: 1600, height: 1200 });
  assert.deepEqual(l.back, { x: 0, y: slot + 66, width: 1600, height: 1067 }, "the back sits in the lower slot, centred");
  // A portrait photo is no taller than the limit, and narrower, centred.
  const p = stitchLayout({ width: 1200, height: 1600 }, { width: 1200, height: 3200 });
  assert.equal(p.height, 2 * MAX_SIDE_PIXELS);
  assert.ok(p.back.width < p.width && p.back.x > 0 && p.back.y >= MAX_SIDE_PIXELS && p.back.y + p.back.height <= p.height);
  assert.ok(p.front.y + p.front.height <= p.height / 2, "the front never crosses the split");
  // Small photos are not scaled up; bad sizes still give a drawable layout.
  assert.deepEqual(stitchLayout({ width: 800, height: 500 }, { width: 800, height: 500 }), { width: 800, height: 1000, front: { x: 0, y: 0, width: 800, height: 500 }, back: { x: 0, y: 500, width: 800, height: 500 } });
  const bad = stitchLayout({ width: 0, height: Number.NaN }, { width: 10, height: 10 });
  assert.ok(bad.width >= 1 && bad.height >= 2);
});

// ---------- card_extract over a two-sided card ----------

interface Fixture {
  sources: { id: string; text: string }[];
  output: unknown;
}
const fixture = JSON.parse(readFileSync("prompts/card_extract/fixtures/two-sided-card.json", "utf8")) as Fixture;
/** The fixture's regions: r1 to r3 on the front (upper half), r4 to r7 on the back (lower half). */
const regions: CardRegion[] = fixture.sources.map((s, i) => ({ id: s.id, text: s.text, box: i < 3 ? box(0.05 + i * 0.12) : box(0.55 + (i - 3) * 0.1) }));

async function gateway(output: unknown): Promise<Gateway> {
  return createGateway({
    text: new SimulatorText({ card_extract: output }),
    purposes: { card_extract: await loadPurpose("prompts", "card_extract") },
    budget: { reserve: async () => true, adjust: async () => undefined },
    dailyTokenBudget: 1_000_000,
    record: async () => {},
    clockMs: () => 0,
  });
}

test("card_extract reads both sides in one call; the merged card keeps the Hindi name as written with the printed English name as its Latin form", async () => {
  const out = await extractCard(await gateway(fixture.output), { cardId: "c1", regions, sides: 2 }, ctx);
  assert.equal(out.status, "extracted");
  if (out.status !== "extracted") return;
  const c = out.card;
  assert.equal(c.sides, 2);
  assert.deepEqual([c.name?.value, c.name?.side, c.nameLatin], ["रवि कुमार", "back", "Ravi Kumar"]);
  assert.deepEqual([c.title?.value, c.title?.side], ["Sales Manager", "front"]);
  assert.deepEqual(c.setAside?.map((a) => [a.name, a.value, a.side]), [["title", "बिक्री प्रमुख", "back"]]);
  assert.deepEqual(c.phones.map((p) => [p.value, p.side, p.confidence]), [["+91 99999 01107", "back", 0.92]]);
  assert.deepEqual(c.emails.map((e) => [e.value, e.side]), [["ravi@sharda.example.com", "back"]]);
  // The capture list's flat fields: the name as written and its Latin form.
  assert.deepEqual([cardFields(c).name, cardFields(c).nameLatin, cardFields(c).phone], ["रवि कुमार", "Ravi Kumar", "+91 99999 01107"]);
});

test("one side: a Devanagari name gets the App's transliteration; the same regions without `sides` are one card as before", async () => {
  const one: CardRegion[] = [{ id: "r1", text: "सुनीता शर्मा", box: box(0.1) }, { id: "r2", text: "+91 99999 01110", box: box(0.7) }];
  const out = await extractCard(await gateway({ fields: [{ name: "name", value: "सुनीता शर्मा", confidence: 0.9, region: "r1" }, { name: "phone", value: "+91 99999 01110", confidence: 0.9, region: "r2" }] }), { cardId: "c2", regions: one }, ctx);
  assert.equal(out.status, "extracted");
  if (out.status !== "extracted") return;
  assert.deepEqual([out.card.name?.value, out.card.nameLatin, out.card.sides, out.card.name?.side, out.card.phones[0]?.side], ["सुनीता शर्मा", "Sunita Sharma", undefined, undefined, undefined]);
  // A Latin card keeps its old shape: no Latin form, no sides.
  const latin = await extractCard(await gateway({ fields: [{ name: "name", value: "Priya Nair", confidence: 0.9, region: "r1" }] }), { cardId: "c3", regions: [{ id: "r1", text: "Priya Nair", box: box(0.1) }] }, ctx);
  assert.ok(latin.status === "extracted" && latin.card.nameLatin === undefined && latin.card.sides === undefined);
});

test("the guard still refuses a value not printed in its region, in any script", async () => {
  const out = await extractCard(await gateway({ fields: [{ name: "name", value: "रवि शर्मा", confidence: 0.9, region: "r4" }] }), { cardId: "c1", regions, sides: 2 }, ctx);
  assert.deepEqual(out, { cardId: "c1", status: "failed", code: "guard" });
});

// ---------- the sync and the capture job ----------

const syncInput = (over: Record<string, unknown>) => ({ clientCaptureId: "abcdefgh1234", eventId: "22222222-2222-4222-8222-222222222222", tag: "hot", agreement: "not_asked", note: "", capturedAt: "2026-12-01T10:00:00.000Z", image: PNG, ...over });

test("the sync keeps `sides` 2 only for a photo that says so", () => {
  const sides = (over: Record<string, unknown>) => {
    const v = validateSync(syncInput(over), "2026-12-04T10:00:00.000Z");
    return v.ok ? v.capture.sides : v.code;
  };
  assert.equal(sides({ sides: "2" }), 2);
  assert.equal(sides({}), 1);
  assert.equal(sides({ sides: "3" }), 1);
  assert.equal(sides({ sides: "two" }), 1);
  assert.equal(sides({ sides: "2", image: null, badgeText: "BEGIN:VCARD\nVERSION:3.0\nFN:Asha Rao\nEMAIL:asha@example.com\nEND:VCARD" }), 1, "a badge has no sides");
});

test("the capture job reads a two-sided photo as one card and stores the Latin name with the name as written", async () => {
  const finished: Parameters<ProcessDeps["finish"]>[2][] = [];
  const people: { name: string }[] = [];
  const stored: StoredCapture = { id: "c1", workspaceId: WS, agreement: "not_asked", capturedBy: null, capturedAt: "2026-12-01T10:00:00.000Z", image: PNG, status: "synced", noticeVersion: "v1", eventName: "Delhi Stationery Expo", fields: { sides: 2 } };
  const deps: ProcessDeps = {
    gateway: await gateway(fixture.output),
    load: async () => stored,
    readCard: async () => ({ ok: true, regions, simulated: false, unreadable: false }),
    ensurePerson: async (_ws, p) => {
      people.push({ name: p.name });
      return "p1";
    },
    recordBasis: async () => undefined,
    finish: async (_ws, _id, r) => void finished.push(r),
  };
  assert.equal(await processCapture(deps, WS, "c1", ctx), "done");
  assert.deepEqual(people, [{ name: "रवि कुमार" }], "the person's name is the one written on the card");
  const r = finished[0];
  assert.ok(r);
  assert.equal(r.card?.sides, 2);
  assert.deepEqual([r.fields.name, r.fields.nameLatin, r.fields.email], ["रवि कुमार", "Ravi Kumar", "ravi@sharda.example.com"]);
  // The same photo without fields.sides is one side: the front's name is kept and the back's is set aside.
  finished.length = 0;
  stored.fields = {};
  await processCapture(deps, WS, "c1", ctx);
  assert.equal(finished[0]?.card?.sides, undefined);
  assert.equal(finished[0]?.fields.name, "Ravi Kumar");
});

// ---------- the review ----------

const reviewInput = (card: ExtractedCard, over: Partial<CaptureReviewInput> = {}): CaptureReviewInput => ({ id: "33333333-3333-4333-8333-333333333333", eventId: "e1", eventName: "Expo", status: "done", fields: {}, card, hasImage: true, simulated: false, reviewedAt: null, ...over });

test("the review shows a two-sided card's sides, the details read from the back, the value set aside and the Latin name", async () => {
  const out = await extractCard(await gateway(fixture.output), { cardId: "c1", regions, sides: 2 }, ctx);
  assert.ok(out.status === "extracted");
  if (out.status !== "extracted") return;
  const view = captureReviewPage({ ok: true, capture: reviewInput(out.card, { fields: { sides: 2 } }) });
  assert.equal(view.state, "ready");
  if (view.state !== "ready") return;
  assert.equal(view.sides, 2);
  assert.equal(view.imageSrc, "/api/captures/33333333-3333-4333-8333-333333333333/image", "one photo holds both sides");
  assert.equal(view.nameLatin, "Ravi Kumar");
  assert.deepEqual(view.fromBack, ["Name", "Phone number", "Email address"]);
  assert.deepEqual(view.setAside, [{ label: "Job title", value: "बिक्री प्रमुख" }]);
  assert.match(TWO_SIDED_WORDS.photo, /front is above, the back below/);
  // A one-sided Latin card shows none of it.
  const plain = captureReviewPage({ ok: true, capture: reviewInput({ ...empty(), name: f("Priya Nair", "r1") }) });
  assert.ok(plain.state === "ready" && plain.sides === 1 && plain.nameLatin === null && plain.fromBack.length === 0 && plain.setAside.length === 0);
  // A nameless two-sided capture says its photo holds both sides.
  const nameless = captureReviewPage({ ok: true, capture: reviewInput(empty(), { status: "unreadable", card: null, fields: { review: "no_name", sides: 2 } }) });
  assert.ok(nameless.state === "name" && nameless.sides === 2);
});

test("confirming keeps the Latin form printed on the card while the name is unchanged, and makes it again from an edited name", async () => {
  const out = await extractCard(await gateway(fixture.output), { cardId: "c1", regions, sides: 2 }, ctx);
  assert.ok(out.status === "extracted");
  if (out.status !== "extracted") return;
  const kept = parseCardCorrections(out.card, () => undefined);
  assert.ok(kept.ok);
  if (!kept.ok) return;
  assert.deepEqual([kept.value.fields.name, kept.value.fields.nameLatin], ["रवि कुमार", "Ravi Kumar"]);
  const edited = parseCardCorrections(out.card, (k) => (k === "name:0" ? "रवि वर्मा" : undefined));
  assert.ok(edited.ok && edited.value.fields.nameLatin === "Ravi Varma" && edited.value.changed.includes("name:0"));
  const latin = parseCardCorrections(out.card, (k) => (k === "name:0" ? "Ravi K" : undefined));
  assert.ok(latin.ok && latin.value.fields.nameLatin === null);
  // The confirmed card lists the name as written and its Latin form.
  const confirmed = captureReviewPage({ ok: true, capture: reviewInput(out.card, { reviewedAt: "2026-12-04T10:00:00.000Z", fields: { name: "रवि कुमार", nameLatin: "Ravi Kumar" } }) });
  assert.ok(confirmed.state === "confirmed");
  if (confirmed.state !== "confirmed") return;
  assert.deepEqual(confirmed.lines.slice(0, 2), [{ label: "Name", value: "रवि कुमार" }, { label: "Name in Latin letters", value: "Ravi Kumar" }]);
});

test("Expo Mode offers the back only for a card photo without one", () => {
  assert.equal(offersBack(null), false);
  assert.equal(offersBack({ kind: "photo" }), true);
  assert.equal(offersBack({ kind: "photo", sides: 2 }), false);
  assert.equal(offersBack({ kind: "badge" }), false);
  assert.equal(BACK_WORDS.button, "Add the back of the card");
});

// ---------- properties (seeded; FAST_CHECK_SEED replays, the seed is printed on failure) ----------

function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261204) >>> 0;
const why = (what: string, run: number) => `${what} (seed ${seed}, run ${run}; replay with FAST_CHECK_SEED=${seed})`;

test("property: any Devanagari or Tamil text gets a transliteration of Latin letters, spaces and kept punctuation only (200 runs)", () => {
  const rnd = mulberry32(seed);
  const pick = (from: number, to: number) => String.fromCodePoint(from + Math.floor(rnd() * (to - from + 1)));
  for (let run = 0; run < 200; run++) {
    const words: string[] = [];
    for (let w = 0; w < 1 + Math.floor(rnd() * 3); w++) {
      const tamil = rnd() < 0.5;
      let word = "";
      for (let i = 0; i < 1 + Math.floor(rnd() * 7); i++) word += tamil ? pick(0x0b82, 0x0bcd) : pick(0x0901, 0x094d);
      words.push(word);
    }
    const text = words.join(" ");
    const latin = toLatin(text);
    assert.match(latin, /^[A-Za-z ]*$/, why(`toLatin(${JSON.stringify(text)}) = ${JSON.stringify(latin)}`, run));
    assert.equal(toLatin(latin), latin, why("a transliteration transliterates to itself", run));
  }
});

test("property: merging never loses a phone or an email, never repeats one, and a single field always comes from a side that had it (200 runs)", () => {
  const rnd = mulberry32(seed ^ 0x5eed);
  const phones = ["+91 99999 01101", "099999 01101", "+91 99999 01102", "+91 99999 01103"];
  const emails = ["a@example.com", "A@Example.com", "b@example.com"];
  const names = ["Ravi Kumar", "रवि कुमार", "Sunita", "சுரேஷ்", null];
  const someOf = (list: string[], y: number) => list.filter(() => rnd() < 0.4).map((v, i) => f(v, `r${i}${y}`, Math.round(rnd() * 100) / 100, y));
  const side = (y: number): ExtractedCard => {
    const n = names[Math.floor(rnd() * names.length)] ?? null;
    return { ...empty(), name: n ? f(n, `n${y}`, 0.9, y) : null, phones: someOf(phones, y), emails: someOf(emails, y) };
  };
  for (let run = 0; run < 200; run++) {
    const front = side(0.1);
    const back = side(0.6);
    const m = mergeSides("c1", front, back);
    const digits = (v: string) => v.replace(/\D/g, "").slice(-10);
    const want = new Set([...front.phones, ...back.phones].map((p) => digits(p.value)));
    assert.deepEqual(new Set(m.phones.map((p) => digits(p.value))), want, why("every phone once", run));
    assert.equal(m.phones.length, want.size, why("no phone twice", run));
    const wantEmails = new Set([...front.emails, ...back.emails].map((e) => e.value.toLowerCase()));
    assert.equal(m.emails.length, wantEmails.size, why("every email once", run));
    if (m.name) assert.ok([front.name?.value, back.name?.value].includes(m.name.value), why("the name came from a side", run));
    else assert.ok(!front.name && !back.name, why("a name is never dropped", run));
    // Nothing is lost: a back name that lost to the front is set aside, unless it was the same name or its Latin form.
    if (front.name && back.name && m.name?.value === front.name.value && m.nameLatin !== back.name.value.trim() && front.name.value !== back.name.value) {
      assert.ok(m.setAside?.some((a) => a.value === back.name?.value), why("the back's name is set aside", run));
    }
  }
});
