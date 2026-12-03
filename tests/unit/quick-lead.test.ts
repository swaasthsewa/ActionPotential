// CR-02 W2-C4 to W2-C6: the quick lead, the person page's actions and the empty states (CR2-R2.4, CR2-R20.1 to CR2-R20.5,
// CR2-P8 pure part). The input rules, identity resolution for a person added by hand, the carried-over reviewer merge, rupees
// as typed, the POST action with fakes, the result words, Edit deal value, and the possible-match rows on /review.
// The Postgres side is in quick-lead-pg.test.ts and the CR2-P8 property test in quick-lead-identity-property-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ManualPersonRefused, parseManualPerson, QUOTE_MAX_MINOR } from "../../src/modules/people/manual.ts";
import { heldBack, manualMatchMerge, normaliseManualIdentity, possibleMatches, snapshotPerson, type MatchCandidate } from "../../src/modules/identity/manual-match.ts";
import { createIdentityResolver, createInMemoryIdentityStore, isManualMatchMerge } from "../../src/modules/identity/index.ts";
import { parseRupees, regroupRupees, rupeeFieldText } from "../../src/modules/pipeline/deal-value.ts";
import {
  CONSENT_OPTIONS,
  DEFAULT_CONSENT,
  DRAFT_WORDS,
  eventOnDay,
  FOLLOW_UP_BODY,
  FOLLOW_UP_SUBJECT,
  QUICK_LEAD_ERRORS,
  quickLeadAction,
  quickLeadDoneView,
  quickLeadErrorMessage,
  quickLeadInput,
  type QuickLeadDeps,
} from "../../src/views/people-new.ts";
import { dealValueAction, dealValueBack, dealValueView } from "../../src/views/people-deal-value.ts";
import { ADD_PERSON, peoplePageView, personActionLinks, timelineItem } from "../../src/views/people.ts";
import { pendingMatchRow, PENDING_MATCH_HELD, reviewAction, reviewPageView, WITHDRAWN_MATCH_NAME, type PendingMatchRecord, type ReviewActionStore } from "../../src/views/review.ts";
import { pipelineBoardView, DEFAULT_FILTERS } from "../../src/views/pipeline-board.ts";
import type { ComposeDraftInput } from "../../src/modules/drafts/contracts.ts";
import type { ManualPersonInput } from "../../src/modules/people/contracts.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const P1 = "0190a000-0000-7000-8000-000000000001";
const P2 = "0190a000-0000-7000-8000-000000000002";
const EV = "0190a000-0000-7000-8000-0000000000e1";
const CTX = { workspaceId: WS, clockOffsetDays: 0 };

// ─── input rules ───

test("parseManualPerson: name and one way to reach them are required; details are normalised (CR2-R20.1)", () => {
  const ok = parseManualPerson({ name: "  Asha   Rao ", phone: "99999 01234", email: " Asha@Example.COM ", organisation: " Rao  Traders ", quoteMinor: 48_500_000, note: " Wants 200 kits ", consentMethod: "card_given" });
  assert.ok(ok.ok);
  assert.deepEqual(ok.value.identity, { name: "Asha Rao", organisation: "Rao Traders", email: "asha@example.com", phone: "+919999901234" });
  assert.equal(ok.value.quoteMinor, 48_500_000);
  assert.equal(ok.value.note, "Wants 200 kits");
  const code = (i: Partial<ManualPersonInput>) => {
    const r = parseManualPerson({ name: "Asha Rao", phone: "+91 99999 01234", consentMethod: "ask_via_qr", ...i } as ManualPersonInput);
    return r.ok ? "ok" : r.code;
  };
  assert.equal(code({ name: "   " }), "name_missing");
  assert.equal(code({ name: "x".repeat(121) }), "name_long");
  assert.equal(code({ phone: undefined }), "contact_missing");
  assert.equal(code({ phone: "12" }), "phone_invalid");
  assert.equal(code({ phone: undefined, email: "not an address" }), "email_invalid");
  assert.equal(code({ organisation: "o".repeat(121) }), "organisation_long");
  assert.equal(code({ quoteMinor: -1 }), "quote_invalid");
  assert.equal(code({ quoteMinor: 1.5 }), "quote_invalid");
  assert.equal(code({ quoteMinor: QUOTE_MAX_MINOR + 1 }), "quote_invalid");
  assert.equal(code({ note: "n".repeat(1001) }), "note_long");
  assert.equal(code({ consentMethod: "self_qr" as never }), "method_invalid");
  assert.equal(code({ quoteMinor: 0 }), "ok");
  assert.equal(new ManualPersonRefused("name_missing").code, "name_missing");
});

// ─── identity resolution for a person added by hand ───

const cand = (over: Partial<MatchCandidate>): MatchCandidate => ({ personId: P1, name: "Asha Rao", organisation: null, status: "active", emails: [], phones: [], ...over });

test("possibleMatches: an email or phone in common, or the same name at the same organisation; never the name alone (CR2-R20.2)", () => {
  const input = normaliseManualIdentity({ name: "Asha Rao", organisation: "Rao Traders", email: "asha@example.com", phone: "+91 99999 01234" })!;
  assert.deepEqual(possibleMatches(input, [cand({ emails: ["asha@example.com"] })]).map((m) => m.kinds), [["email"]]);
  assert.deepEqual(possibleMatches(input, [cand({ phones: ["+919999901234"], status: "withdrawn" })]).map((m) => [m.kinds, m.status]), [[["phone"], "withdrawn"]]);
  assert.deepEqual(possibleMatches(input, [cand({ organisation: "rao  traders" })]).map((m) => m.kinds), [["name_organisation"]]);
  assert.deepEqual(possibleMatches(input, [cand({ organisation: null })]), [], "the same name alone is not a match");
  assert.deepEqual(possibleMatches(normaliseManualIdentity({ name: "Asha Rao", phone: "+91 99999 01299" })!, [cand({ organisation: "Rao Traders" })]), [], "no organisation typed: no name match");
  // Strongest first, then by id.
  const two = possibleMatches(input, [cand({ personId: P2, organisation: "Rao Traders" }), cand({ personId: P1, phones: ["+919999901234"], emails: ["asha@example.com"] })]);
  assert.deepEqual(two.map((m) => [m.personId, m.kinds]), [[P1, ["email", "phone"]], [P2, ["name_organisation"]]]);
  assert.deepEqual(heldBack(input, two), { email: "asha@example.com", phone: "+919999901234" });
  assert.deepEqual(heldBack(input, [two[1]!]), { email: null, phone: null });
});

test("a reviewer's Same person on a quick lead is a Merge of two anchors that resolve carries over as it is (CR2-R20.2)", async () => {
  const store = createInMemoryIdentityStore();
  const survivor = snapshotPerson({ id: P1, name: "Asha Rao", organisation: null, emails: ["asha@example.com"], phones: [] });
  const added = snapshotPerson({ id: P2, name: "Asha R", organisation: null, emails: [], phones: ["+919999901234"] });
  const merge = manualMatchMerge({ reviewItemId: "item-1", seq: 1, at: "2026-12-03T10:00:00.000Z", survivor, merged: added });
  assert.equal(isManualMatchMerge(merge), true);
  assert.equal(merge.value, "manual:item-1");
  await store.save(WS, { people: [survivor], merges: [merge], proposals: [] });
  // The anchors as the pipeline loads them: the merged-away one even if a caller passes it.
  const items = [
    { id: `anchor:${P1}`, personId: P1, name: "Asha Rao", emails: ["asha@example.com"] },
    { id: `anchor:${P2}`, personId: P2, name: "Asha R", phones: ["+919999901234"] },
    { id: "s1", name: "Asha Rao", email: "asha@example.com" },
  ];
  const state = await createIdentityResolver({ store }).resolve(items, CTX);
  assert.ok(state.merges.some((m) => m.id === merge.id && m.status === "applied"), "the reviewer's merge is kept");
  assert.equal(state.people.some((p) => p.id === P2), false, "the person merged away takes no part");
  assert.ok(state.people.some((p) => p.id === P1 && p.sourceItemIds.includes("s1")), "imports still join the survivor");
  // Undo restores both (here with no later import merge, which would have to be undone first), and resolve keeps them apart.
  const quiet = createInMemoryIdentityStore();
  await quiet.save(WS, { people: [survivor], merges: [merge], proposals: [] });
  const resolver = createIdentityResolver({ store: quiet });
  const anchors = items.slice(0, 2);
  assert.equal((await resolver.resolve(anchors, CTX)).people.some((p) => p.id === P2), false);
  await resolver.undoMerge(merge.id, CTX);
  const after = await resolver.resolve(anchors, CTX);
  assert.ok(after.people.some((p) => p.id === P2), "after Undo the new person is back");
  assert.ok(after.merges.some((m) => m.id === merge.id && m.status === "undone"));
});

// ─── rupees as typed ───

test("parseRupees reads rupees with Indian or international grouping and stores paise; rupeeFieldText groups the Indian way", () => {
  assert.deepEqual(parseRupees("4,85,000"), { ok: true, minor: 48_500_000 });
  assert.deepEqual(parseRupees("₹ 485000"), { ok: true, minor: 48_500_000 });
  assert.deepEqual(parseRupees("485,000.5"), { ok: true, minor: 48_500_050 });
  assert.deepEqual(parseRupees("  "), { ok: true, minor: null });
  assert.deepEqual(parseRupees("5 lakh"), { ok: false, code: "not_a_number" });
  assert.deepEqual(parseRupees("12.345"), { ok: false, code: "not_a_number" });
  assert.deepEqual(parseRupees("-5"), { ok: false, code: "not_a_number" });
  assert.deepEqual(parseRupees("1000000001"), { ok: false, code: "too_large" });
  assert.equal(rupeeFieldText(48_500_000), "4,85,000");
  assert.equal(rupeeFieldText(125_050), "1,250.50");
  assert.equal(rupeeFieldText(null), "");
  assert.equal(regroupRupees("1234567"), "12,34,567");
  assert.equal(regroupRupees("abc"), "abc");
});

// ─── the form and the action ───

test("the form: the safe consent method is the default, and the follow-up body has no numbers (CR2-R20.1)", () => {
  assert.equal(DEFAULT_CONSENT, "ask_via_qr");
  assert.equal(CONSENT_OPTIONS[0]?.value, "ask_via_qr");
  assert.deepEqual(CONSENT_OPTIONS.map((o) => o.value).sort(), ["ask_via_qr", "card_given", "staff_verbal"]);
  assert.doesNotMatch(FOLLOW_UP_BODY + FOLLOW_UP_SUBJECT, /\d/);
  for (const t of [...Object.values(QUICK_LEAD_ERRORS), ...Object.values(DRAFT_WORDS)]) assert.doesNotMatch(t, /!/);
  const i = quickLeadInput({ name: "Asha Rao", phone: " ", email: "asha@example.com", quote: "4,85,000", consent: "card_given", draft: "1", event: EV.toUpperCase() });
  assert.ok(i.ok);
  assert.deepEqual(i.input, { name: "Asha Rao", email: "asha@example.com", quoteMinor: 48_500_000, consentMethod: "card_given" });
  assert.equal(i.draft, true);
  assert.equal(i.event, EV);
  assert.deepEqual(quickLeadInput({ name: "A", phone: "1", quote: "lots" }), { ok: false, code: "quote_invalid" });
  assert.deepEqual(quickLeadInput({ name: "A", phone: "1", consent: "self_qr" }), { ok: false, code: "method_invalid" });
  assert.equal(quickLeadErrorMessage("unavailable"), QUICK_LEAD_ERRORS.unavailable);
  assert.equal(quickLeadErrorMessage("<script>"), null);
});

function deps(over: Partial<QuickLeadDeps> = {}) {
  const calls: { create: ManualPersonInput[]; compose: ComposeDraftInput[]; event: (string | null)[] } = { create: [], compose: [], event: [] };
  const d: QuickLeadDeps = {
    ctx: CTX,
    memberId: MEMBER,
    create: async (input) => (calls.create.push(input), { personId: P1 }),
    compose: async (input) => (calls.compose.push(input), { ok: true, draft: { id: "d1" } as never }),
    boothEvent: async (named) => (calls.event.push(named), EV),
    refusalCode: (e) => (e instanceof ManualPersonRefused ? e.code : null),
    ...over,
  };
  return { d, calls };
}

test("quickLeadAction: a new person, a follow-up composed with origin manual on WhatsApp, and fixed codes in the address", async () => {
  const { d, calls } = deps();
  const r = await quickLeadAction(d, { name: "Asha Rao", phone: "+91 99999 01234", consent: "card_given", draft: "1" });
  assert.equal(r.location, `/people/new?done=added&person=${P1}&method=card_given&draft=composed`);
  assert.equal(calls.compose.length, 1);
  assert.deepEqual(
    { ...calls.compose[0] },
    { personId: P1, purpose: "follow_up", channel: "whatsapp", origin: "manual", body: FOLLOW_UP_BODY, actor: MEMBER },
  );
  const email = deps();
  await quickLeadAction(email.d, { name: "Asha Rao", email: "asha@example.com", consent: "card_given", draft: "1" });
  assert.equal(email.calls.compose[0]?.channel, "email");
  assert.equal(email.calls.compose[0]?.subject, FOLLOW_UP_SUBJECT);
  assert.doesNotMatch(r.location, /Asha|9999/, "nothing typed travels in the address");
});

test("quickLeadAction: a possible match drafts nothing and says so; ask_via_qr names the booth event (CR2-R20.2)", async () => {
  const m = deps({ create: async () => ({ personId: P2, matched: { id: P1, name: "Asha Rao" } }) });
  const r = await quickLeadAction(m.d, { name: "Asha Rao", phone: "+91 99999 01234", consent: "ask_via_qr", draft: "1", event: EV });
  assert.equal(r.location, `/people/new?done=added&person=${P2}&method=ask_via_qr&match=1&draft=held`);
  assert.equal(m.calls.compose.length, 0, "no draft for a possible match");
  assert.equal(m.calls.event.length, 0, "no booth QR while a reviewer decides");
  const q = deps();
  const r2 = await quickLeadAction(q.d, { name: "Asha Rao", phone: "+91 99999 01234", event: EV });
  assert.equal(r2.location, `/people/new?done=added&person=${P1}&method=ask_via_qr&event=${EV}`);
  assert.deepEqual(q.calls.event, [EV]);
  const none = deps({ boothEvent: async () => null });
  assert.equal((await quickLeadAction(none.d, { name: "Asha Rao", phone: "+91 99999 01234" })).location, `/people/new?done=added&person=${P1}&method=ask_via_qr`);
});

test("quickLeadAction: a blocked draft, a refusal and a failure each have a fixed code", async () => {
  const blocked = deps({ compose: async () => ({ ok: false, blocked: { reason: "no_basis", message: "x" } }) });
  assert.match((await quickLeadAction(blocked.d, { name: "A", phone: "+91 99999 01234", consent: "staff_verbal", draft: "1" })).location, /&draft=no_basis$/);
  const refused = deps({ create: async () => Promise.reject(new ManualPersonRefused("phone_invalid")) });
  assert.equal((await quickLeadAction(refused.d, { name: "A", phone: "12" })).location, "/people/new?error=phone_invalid");
  const seen: unknown[] = [];
  const broken = deps({ create: async () => Promise.reject(new Error("db down")), onError: (e) => seen.push(e) });
  assert.equal((await quickLeadAction(broken.d, { name: "A", phone: "+91 99999 01234" })).location, "/people/new?error=unavailable");
  assert.equal(seen.length, 1);
  const composeFails = deps({ compose: async () => Promise.reject(new Error("x")) });
  assert.match((await quickLeadAction(composeFails.d, { name: "A", phone: "+91 99999 01234", draft: "1" })).location, /&draft=failed/);
});

test("quickLeadDoneView: what was recorded, the review link for a match, the booth QR for ask_via_qr", () => {
  const card = quickLeadDoneView({ done: "added", person: P1, method: "card_given", draft: "composed" }, "Asha Rao")!;
  assert.equal(card.heading, "Asha Rao was added");
  assert.match(card.lines[0]!, /card was recorded/);
  assert.deepEqual(card.draft, { text: DRAFT_WORDS.composed, href: "/approvals" });
  assert.equal(card.qr, null);
  const match = quickLeadDoneView({ done: "added", person: P2, method: "card_given", match: "1", draft: "held" }, "Asha R")!;
  assert.deepEqual(match.review, { label: "Open Review", href: "/review" });
  assert.match(match.lines[0]!, /no consent was recorded/);
  assert.equal(match.qr, null);
  assert.equal(quickLeadDoneView({ done: "added", person: P1, method: "ask_via_qr", event: EV }, null)?.qr, "show");
  assert.equal(quickLeadDoneView({ done: "added", person: P1, method: "ask_via_qr" }, null)?.qr, "open_event");
  assert.equal(quickLeadDoneView({ done: "added", person: P1, method: "ask_via_qr" }, null)?.heading, "The person was added");
  assert.equal(quickLeadDoneView({ done: "added", person: "nope" }, null), null);
  assert.equal(quickLeadDoneView({}, null), null);
});

test("eventOnDay: the event on today, the latest to start; none outside the dates", () => {
  const events = [
    { id: "a", startsOn: "2026-12-01", endsOn: "2026-12-05" },
    { id: "b", startsOn: "2026-12-03", endsOn: null },
    { id: "c", startsOn: null, endsOn: null },
  ];
  assert.equal(eventOnDay(events, "2026-12-03"), "b");
  assert.equal(eventOnDay(events, "2026-12-04"), "a");
  assert.equal(eventOnDay(events, "2026-12-06"), null);
});

// ─── Edit deal value ───

test("dealValueAction saves paise and goes back to the person page with a fixed code (CR2-R20.4)", async () => {
  const saved: (number | null)[] = [];
  const save = async (_id: string, v: number | null) => (saved.push(v), { ok: true as const, opportunityId: "o", personId: P1, changed: v !== 100 });
  const back = `/people/${P1}`;
  assert.equal((await dealValueAction({ save }, "o", { value: "4,85,000", back })).location, `${back}?done=value_saved#deal-value`);
  assert.equal((await dealValueAction({ save }, "o", { value: "", back })).location, `${back}?done=value_saved#deal-value`);
  assert.equal((await dealValueAction({ save }, "o", { value: "1", back })).location, `${back}?done=value_same#deal-value`);
  assert.deepEqual(saved, [48_500_000, null, 100]);
  assert.equal((await dealValueAction({ save }, "o", { value: "five", back })).location, `${back}?error=value_bad#deal-value`);
  assert.equal((await dealValueAction({ save: async () => ({ ok: false, code: "closed" }) }, "o", { value: "5", back })).location, `${back}?error=value_gone#deal-value`);
  assert.equal((await dealValueAction({ save: async () => Promise.reject(new Error("x")) }, "o", { value: "5", back: "https://evil.example.com" })).location, "/pipeline?error=value_unavailable#deal-value");
  assert.equal(dealValueBack("/people/../admin"), "/pipeline");
  const v = dealValueView(P1, { id: "0190a000-0000-7000-8000-0000000000d1", valueMinor: 48_500_000 });
  assert.equal(v.current, "Quoted now: ₹4,85,000");
  assert.equal(v.form?.value, "4,85,000");
  assert.equal(v.form?.action, "/api/opportunities/0190a000-0000-7000-8000-0000000000d1/value");
  assert.equal(dealValueView(P1, null).form, null);
});

test("the person page's actions: Draft message, Add reminder, Edit deal value, Draft admissions update (CR2-R20.4)", () => {
  assert.deepEqual(personActionLinks({ deal: false, admissions: false }).map((a) => a.label), ["Draft message", "Add reminder"]);
  assert.deepEqual(personActionLinks({ deal: true, admissions: true }).map((a) => a.href), ["#draft-composer", "#add-reminder", "#deal-value", "#admissions-update"]);
  assert.equal(timelineItem({ id: "i", occurredAt: "2026-12-03T10:00:00Z", channel: "manual", direction: "note", summary: "Wants a quote", sourceKind: null, sourceAuthor: null, quote: null }).title, "Note, added by hand");
});

// ─── empty states and the review rows ───

test("the empty People, Pipeline and Review pages offer Add a person beside the import (CR2-R20.5)", async () => {
  const people = await peoplePageView({ ok: true, people: [], ctx: CTX }, "");
  assert.deepEqual(people.action, { label: "Add your first import", href: "/imports/new" });
  assert.deepEqual(people.addPerson, ADD_PERSON);
  const board = pipelineBoardView({ ok: true, ctx: CTX, deals: [], stalled: new Set() }, DEFAULT_FILTERS, { role: "owner", demo: false });
  assert.equal(board.state, "empty");
  assert.deepEqual(board.action, { label: "Add your first import", href: "/imports/new" });
  assert.deepEqual(board.addPerson, ADD_PERSON);
  const review = reviewPageView({ ok: true, records: [] });
  assert.deepEqual(review.addPerson, ADD_PERSON);
  assert.equal(reviewPageView({ ok: false }).addPerson, null);
});

const match = (over: Partial<PendingMatchRecord> = {}): PendingMatchRecord => ({
  itemId: "33333333-3333-4333-8333-333333333333",
  at: "2026-12-03T10:00:00.000Z",
  kinds: ["phone"],
  added: { id: P2, name: "Asha R", organisation: null, status: "active", emails: [], phones: [] },
  existing: { id: P1, name: "Asha Rao", organisation: "Rao Traders", status: "active", emails: [], phones: ["+919999901234"] },
  ...over,
});

test("a quick lead's possible match on /review: both people, why, and what waits; a withdrawn person is not named (CR2-P8)", () => {
  const row = pendingMatchRow(match());
  assert.equal(row.detail, "Asha R was added by hand with the same phone number as Asha Rao. They were not merged.");
  assert.equal(row.held, PENDING_MATCH_HELD);
  assert.deepEqual(row.people[1], { name: "Asha Rao", lines: ["Rao Traders", "+919999901234"], href: `/people/${P1}`, role: "Already in your people" });
  const gone = pendingMatchRow(match({ kinds: ["email", "phone"], existing: { ...match().existing, status: "withdrawn" } }));
  assert.equal(gone.people[1].name, WITHDRAWN_MATCH_NAME);
  assert.equal(gone.people[1].href, null);
  assert.doesNotMatch(JSON.stringify(gone), /Asha Rao|99999/);
  assert.match(gone.detail, /the same email address and the same phone number as a person who withdrew/);
  const page = reviewPageView({ ok: true, records: [], matches: [match()] });
  assert.equal(page.sentence, "1 item is waiting for your review");
  assert.equal(page.matches.length, 1);
});

test("reviewAction: match_same and match_keep take an item id and answer fixed codes", async () => {
  const calls: unknown[] = [];
  const rec = (name: string) => async (id: string) => (calls.push([name, id]), "done" as const);
  const store = { sameMatch: rec("same"), keepMatch: rec("keep") } as unknown as ReviewActionStore;
  const item = "33333333-3333-4333-8333-333333333333";
  const d = { store, ctx: CTX, memberId: MEMBER };
  assert.equal((await reviewAction(d, { action: "match_same", itemId: item })).location, "/review?done=match_merged");
  assert.equal((await reviewAction(d, { action: "match_keep", itemId: item })).location, "/review?done=match_kept");
  assert.equal((await reviewAction(d, { action: "match_same", itemId: "x" })).location, "/review?error=badForm");
  assert.deepEqual(calls, [["same", item], ["keep", item]]);
});
