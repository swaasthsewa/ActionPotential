// CR-02 W3-C8 (CR2-R34.1, CR2-P8; CR1-R50.1, CR-S05): the pure rules of pending identity matches from public forms, handshake
// answers and cards (src/modules/identity/pending-match.ts) and their rows on /review (src/views/review.ts): only an email or a
// phone counts for a public path; the handshake's split of the visitor's details; a withdrawn person becomes active only through
// their own fresh answer; the row's words for each path; no "Same person" for someone under 18; the "minor" refusal's words.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contactDetails,
  contactMatches,
  heldAsMatches,
  PENDING_DETAIL,
  PENDING_VIAS,
  pendingViaOf,
  splitForHandshake,
  statusAfterSamePerson,
} from "../../src/modules/identity/pending-match.ts";
import { reviewIdentityKey } from "../../src/modules/identity/pending-match-pg.ts";
import { reviewIdentityLockKey } from "../../src/modules/extract/pipeline/index.ts";
import {
  MINOR_MATCH_LINE,
  PENDING_MATCH_HELD,
  PENDING_MATCH_WORDS,
  pendingMatchRow,
  reviewAction,
  REVIEW_ERRORS,
  WITHDRAWN_MATCH_LINE,
  WITHDRAWN_MATCH_NAME,
  WITHDRAWN_RETURN_LINE,
  type PendingMatchRecord,
  type ReviewActionStore,
} from "../../src/views/review.ts";

const A = "0190f0e0-0000-7000-8000-000000000001";
const B = "0190f0e0-0000-7000-8000-000000000002";
const C = "0190f0e0-0000-7000-8000-000000000003";

test("a public path acts on an email or a phone only; a name at an organisation alone is not a match (CR2-R34.1)", () => {
  const out = contactMatches([
    { personId: A, name: "Asha", kinds: ["email", "name_organisation"], status: "active" },
    { personId: B, name: "Ravi", kinds: ["name_organisation"], status: "active" },
    { personId: C, name: null, kinds: ["phone"], status: "withdrawn" },
  ]);
  assert.deepEqual(out, [
    { personId: A, name: "Asha", kinds: ["email"], status: "active" },
    { personId: C, name: null, kinds: ["phone"], status: "withdrawn" },
  ]);
  assert.deepEqual(contactDetails({ email: "a@example.com", phone: "+919999901001" }), [
    { kind: "email", value: "a@example.com" },
    { kind: "phone", value: "+919999901001" },
  ]);
  assert.deepEqual(contactDetails({ email: null, phone: null }), []);
});

test("the handshake keeps what the capture's person holds, takes what no one holds, and holds back what someone else holds", () => {
  const details = contactDetails({ email: "own@example.com", phone: "+919999901002" });
  const free = splitForHandshake(A, details, new Map([["email:own@example.com", A]]));
  assert.deepEqual(free, { own: [{ kind: "email", value: "own@example.com" }], free: [{ kind: "phone", value: "+919999901002" }], held: [] });
  const held = splitForHandshake(A, details, new Map([["email:own@example.com", B], ["phone:+919999901002", B]]));
  assert.deepEqual(held.free, []);
  assert.deepEqual(held.held.map((h) => [h.kind, h.holder]), [["email", B], ["phone", B]]);
  const matches = heldAsMatches(held.held, new Map([[B, { name: "Ravi", status: "withdrawn" as const }]]));
  assert.deepEqual(matches, [{ personId: B, name: "Ravi", status: "withdrawn", kinds: ["email", "phone"] }], "one match per holder, email first");
  const two = heldAsMatches([{ kind: "phone", value: "+919999901003", holder: C }, { kind: "email", value: "x@example.com", holder: B }], new Map());
  assert.deepEqual(two.map((m) => [m.personId, m.kinds]), [[B, ["email"]], [C, ["phone"]]], "email holder first");
});

test("Same person makes a withdrawn person active only through their own live answer, never for someone under 18 (CR-S05)", () => {
  assert.equal(statusAfterSamePerson({ status: "withdrawn", minor: false }, true), "active");
  assert.equal(statusAfterSamePerson({ status: "withdrawn", minor: false }, false), "withdrawn");
  assert.equal(statusAfterSamePerson({ status: "withdrawn", minor: true }, true), "withdrawn");
  assert.equal(statusAfterSamePerson({ status: "active", minor: false }, false), "active");
});

test("every path has fixed words, an unknown or missing path reads as a quick lead, and the lock key is pipeline_resolve's", () => {
  for (const via of PENDING_VIAS) {
    assert.ok(PENDING_DETAIL[via].length > 0);
    assert.ok(PENDING_MATCH_WORDS[via].label.endsWith("this may be someone you already have"));
  }
  assert.equal(pendingViaOf(undefined), "quick_lead");
  assert.equal(pendingViaOf("something_else"), "quick_lead");
  assert.equal(pendingViaOf("visitor_form"), "visitor_form");
  assert.equal(PENDING_MATCH_WORDS.quick_lead.held, PENDING_MATCH_HELD, "the W2-C4 words stay for a quick lead");
  assert.equal(reviewIdentityKey(A), reviewIdentityLockKey(A), "one lock for every identity change (W3-L2)");
});

const record = (over: Partial<PendingMatchRecord> = {}): PendingMatchRecord => ({
  itemId: "0190f0e0-0000-7000-8000-0000000000aa",
  at: "2026-12-08T10:00:00.000Z",
  kinds: ["email"],
  added: { id: A, name: "Neha Visitor", organisation: null, status: "active", emails: [], phones: ["+919999901004"] },
  existing: { id: B, name: "Neha Existing", organisation: "Rao Traders", status: "active", emails: ["neha@example.com"], phones: [] },
  ...over,
});

test("a booth form's row says where it came from, what was recorded and that nothing was merged", () => {
  const row = pendingMatchRow(record({ via: "visitor_form", selfConsent: true }));
  assert.equal(row.reasonLabel, "Booth form: this may be someone you already have");
  assert.equal(row.detail, "Neha Visitor sent the booth form with the same email address as Neha Existing. They were not merged.");
  assert.equal(row.held, PENDING_MATCH_WORDS.visitor_form.held);
  assert.deepEqual(row.people.map((p) => p.role), ["From the booth form", "Already in your people"]);
  assert.equal(row.sameLabel, "Same person: merge into the one you had");
  const card = pendingMatchRow(record({ via: "card_capture" }));
  assert.equal(card.detail, "Neha Visitor was read from a card with the same email address as Neha Existing. They were not merged.");
  assert.match(card.held, /no follow-up was drafted/);
  const hs = pendingMatchRow(record({ via: "handshake", kinds: ["phone"] }));
  assert.equal(hs.detail, "Neha Visitor answered your handshake code with the same phone number as Neha Existing. They were not merged.");
});

test("a withdrawn person is not named; the row says when their own answer would make them active again", () => {
  const withdrawn = { id: B, name: "Hidden Name", organisation: null, status: "withdrawn" as const, emails: ["hidden@example.com"], phones: [] };
  const back = pendingMatchRow(record({ via: "visitor_form", selfConsent: true, existing: withdrawn }));
  assert.equal(back.people[1].name, WITHDRAWN_MATCH_NAME);
  assert.deepEqual(back.people[1].lines, [WITHDRAWN_RETURN_LINE]);
  assert.equal(back.people[1].href, null);
  assert.ok(!JSON.stringify(back).includes("Hidden") && !JSON.stringify(back).includes("hidden@"), "nothing of theirs is shown");
  // A card or a quick lead never re-activates anyone, so the row says nothing changes.
  for (const via of ["card_capture", "quick_lead"] as const) assert.deepEqual(pendingMatchRow(record({ via, selfConsent: true, existing: withdrawn })).people[1].lines, [WITHDRAWN_MATCH_LINE]);
  assert.deepEqual(pendingMatchRow(record({ via: "visitor_form", selfConsent: false, existing: withdrawn })).people[1].lines, [WITHDRAWN_MATCH_LINE]);
});

test("no Same person for someone under 18, and the minor refusal has fixed words (CR2-P5)", async () => {
  const row = pendingMatchRow(record({ via: "visitor_form", existing: { id: B, name: "Student", organisation: null, status: "active", emails: [], phones: ["+919999901005"], minor: true } }));
  assert.equal(row.sameLabel, null);
  assert.deepEqual(row.people[1].lines, [MINOR_MATCH_LINE]);
  assert.equal(row.keepLabel, "Keep as two people");
  const store = { sameMatch: async () => "minor" } as unknown as ReviewActionStore;
  const out = await reviewAction({ store, ctx: { workspaceId: A, clockOffsetDays: 0 }, memberId: B }, { action: "match_same", itemId: "0190f0e0-0000-7000-8000-0000000000aa" });
  assert.deepEqual(out, { location: "/review?error=minor", error: REVIEW_ERRORS.minor });
});
