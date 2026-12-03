// The event recap's staff attribution and quoted pipeline (CR-02 W2-E8; CR2-R24.1; original task 54, AC-R3.11). Pure:
// staffRecap and staffRecapView in src/views/event-recap.ts. The Postgres reads are tests/unit/event-recap-staff-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FORMER_MEMBER, NO_MEMBER, NOT_MEASURED, memberName, staffRecap, staffRecapView, type StaffCaptureInput } from "../../src/views/event-recap.ts";

const members = [
  { id: "m-owner", email: "owner@example.com" },
  { id: "m-staff", email: "staff@example.com" },
  { id: "m-gone", email: null },
];
const cap = (memberId: string | null, agreement: string, minor = false, guardianRequest = false): StaffCaptureInput => ({ memberId, agreement, minor, guardianRequest });

test("CR2-R24.1: per member, captures, the consent rate of adult captures, minors on their own, and drafts approved", () => {
  const r = staffRecap({
    members,
    captures: [
      cap("m-staff", "card_given"),
      cap("m-staff", "staff_verbal"),
      cap("m-staff", "not_asked"),
      cap("m-staff", "not_asked", true, true),
      cap("m-staff", "not_asked", true, false),
      cap("m-owner", "not_asked"),
      cap("m-gone", "card_given"),
      cap(null, "card_given"),
    ],
    approvedDrafts: [
      { memberId: "m-staff", draftId: "d1" },
      { memberId: "m-staff", draftId: "d1" },
      { memberId: "m-staff", draftId: "d2" },
      { memberId: "m-owner", draftId: "d2" },
    ],
    quoted: { minor: 48_500_000, deals: 2 },
  });
  const staff = r.rows.find((x) => x.memberId === "m-staff");
  assert.deepEqual(staff, { memberId: "m-staff", name: "staff@example.com", captures: 5, adults: 3, agreed: 2, consentRate: 2 / 3, minors: 2, minorsWithGuardian: 1, draftsApproved: 2 });
  const owner = r.rows.find((x) => x.memberId === "m-owner");
  assert.equal(owner?.consentRate, 0);
  assert.equal(owner?.draftsApproved, 1);
  assert.equal(r.rows.find((x) => x.memberId === "m-gone")?.name, FORMER_MEMBER);
  assert.equal(r.rows.find((x) => x.memberId === null)?.name, NO_MEMBER);
  // Most captures first.
  assert.equal(r.rows[0]?.memberId, "m-staff");
  // A draft linked to two members counts for each, and once in the total.
  assert.equal(r.totals.draftsApproved, 2);
  assert.deepEqual({ captures: r.totals.captures, adults: r.totals.adults, agreed: r.totals.agreed, minors: r.totals.minors }, { captures: 8, adults: 6, agreed: 4, minors: 2 });
  assert.equal(r.quoted.minor, 48_500_000);
});

test("a member who captured only minors has no consent rate, never a false 0%", () => {
  const r = staffRecap({ members, captures: [cap("m-staff", "not_asked", true, true)], approvedDrafts: [], quoted: { minor: 0, deals: 0 } });
  assert.equal(r.rows[0]?.consentRate, null);
  const v = staffRecapView(r);
  assert.equal(v.rows[0]?.consent, NOT_MEASURED);
  assert.equal(v.rows[0]?.minors, "1 (1 with a guardian request)");
  assert.equal(v.totals, null, "one member needs no totals row");
});

test("the view: one sentence, percent and counts, Quoted value in ₹ with Indian grouping, and the definitions", () => {
  const r = staffRecap({
    members,
    captures: [cap("m-staff", "card_given"), cap("m-staff", "not_asked"), cap("m-staff", "staff_verbal"), cap("m-owner", "card_given")],
    approvedDrafts: [{ memberId: "m-staff", draftId: "d1" }],
    quoted: { minor: 48_500_000, deals: 2 },
  });
  const v = staffRecapView(r);
  assert.equal(v.sentence, "2 members captured 4 cards in Expo Mode here; 1 draft for those people was approved.");
  assert.deepEqual(v.rows[0], { key: "m-staff", name: "staff@example.com", captures: "3", consent: "67% (2 of 3)", minors: "None", drafts: "1" });
  assert.equal(v.totals?.consent, "75% (3 of 4)");
  assert.equal(v.quoted.value, "Quoted value ₹4,85,000");
  assert.equal(v.quoted.detail, "Across 2 open deals of the people captured here, each with the quote that states its amount.");
  assert.ok(v.definitions.some((d) => d.startsWith("Drafts approved:")));
  assert.ok(!/recoverable/i.test(JSON.stringify(v)), "OD-U: Quoted value, never Recoverable");

  const empty = staffRecapView(staffRecap({ members: [], captures: [], approvedDrafts: [], quoted: { minor: 0, deals: 0 } }));
  assert.equal(empty.sentence, "No one has captured a card in Expo Mode at this event yet.");
  assert.equal(empty.quoted.value, "Quoted value ₹0");
  assert.match(empty.quoted.detail, /No open deal/);
});

test("memberName shows the member's email, as the admin Members tab does", () => {
  assert.equal(memberName("m-owner", members), "owner@example.com");
  assert.equal(memberName("m-unknown", members), FORMER_MEMBER);
  assert.equal(memberName(null, members), NO_MEMBER);
});
