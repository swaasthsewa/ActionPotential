// Task 16.1: the StatusBadge map and its six icons (CR1-R12.1, CR1-R12.2, AC-R34.12, AC-R34.6), and the badge each page view
// picks for its statuses. The page views keep their status words, so a badge's word must equal the word the view states.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BADGE_KINDS, TONE_TINTS, isBadgeKind, simulatedLabel, statusBadge, type BadgeKind } from "../../components/shell-model.ts";
import { ICON_NAMES, ICON_PATHS } from "../../components/icons/paths.ts";
import { approvalRow, type ApprovalRecord } from "../../src/views/approvals.ts";
import { importRowView } from "../../src/views/imports.ts";
import { consentBadge, consentLabel } from "../../src/views/people.ts";
import { reviewRow, duplicateRow, type ReviewRecord } from "../../src/views/review.ts";
import type { Draft } from "../../src/modules/drafts/index.ts";
import type { NextActionFacts } from "../../src/modules/next-action/index.ts";

const PILL_TINTS = ["coral", "leaf", "sun", "glass", "plum", "solid"];

test("every badge kind has a plain word, a tone with a pill tint and one of the six icons", () => {
  assert.ok(BADGE_KINDS.length >= 8);
  const words = new Set<string>();
  for (const k of BADGE_KINDS) {
    const b = statusBadge(k);
    assert.equal(b.kind, k);
    // A board deal card's badge may add a short second phrase after a middle dot ("Blocked · withdrawn", D2).
    assert.match(b.word, /^[A-Z][a-z -]+( · [a-z -]+)?$/, `${k}: one plain phrase, no codes`);
    assert.ok(!words.has(b.word), `${k}: the word "${b.word}" is used once`);
    words.add(b.word);
    assert.ok(Object.hasOwn(TONE_TINTS, b.tone), `${k}: known tone`);
    assert.ok(PILL_TINTS.includes(b.tint), `${k}: tint is a pill tint`);
    assert.equal(b.tint, TONE_TINTS[b.tone]);
    assert.ok((ICON_NAMES as readonly string[]).includes(b.icon), `${k}: icon is one of the six`);
    assert.equal(b.className, `pill ${b.tint} status-badge`);
  }
});

test("tones map to distinct pill tints, so a tone always reads as the same colour", () => {
  const tints = Object.values(TONE_TINTS);
  assert.equal(new Set(tints).size, tints.length);
  assert.equal(statusBadge("blocked").tint, "coral");
  assert.equal(statusBadge("approved").tint, "leaf");
  assert.equal(statusBadge("approval_waiting").tint, "sun");
});

test("there are six icons, each drawn differently, and every one is used", () => {
  assert.deepEqual([...ICON_NAMES], ["ok", "waiting", "blocked", "alert", "info", "simulated"]);
  const drawings = ICON_NAMES.map((n) => ICON_PATHS[n].join(" "));
  assert.equal(new Set(drawings).size, 6, "no two icons share a drawing");
  for (const n of ICON_NAMES) {
    assert.ok(ICON_PATHS[n].length > 0, n);
    for (const d of ICON_PATHS[n]) assert.match(d, /^M[\d.\s,a-zA-Z-]+$/, `${n}: plain path data`);
  }
  const used = new Set<string>([...BADGE_KINDS.map((k) => statusBadge(k).icon), simulatedLabel().icon]);
  assert.deepEqual([...used].sort(), [...ICON_NAMES].sort());
});

test("isBadgeKind accepts only kinds in the map", () => {
  assert.equal(isBadgeKind("approved"), true);
  assert.equal(isBadgeKind("toString"), false);
  assert.equal(isBadgeKind(3), false);
});

const draft = (over: Partial<Draft> = {}): Draft => ({
  id: "d1", workspaceId: "w", personId: "p1", channel: "email", purpose: "follow_up", body: "Hello", subject: "Hi", evidenceRefs: [],
  status: "waiting", blockedReason: null, approvedBy: null, handedOverAt: null, createdAt: "2026-03-01T00:00:00Z", simulated: false, ...over,
});
const approval = (over: Partial<Draft> = {}): ApprovalRecord => ({ draft: draft(over), personName: "Asha", personStatus: "active" });

const sameWord = (badge: BadgeKind, word: string) => assert.equal(statusBadge(badge).word, word, badge);

test("Approvals: waiting, approved and blocked drafts get their badges, with the same words", () => {
  const want: [Draft["status"], BadgeKind][] = [["waiting", "approval_waiting"], ["approved", "approved"], ["blocked", "blocked"]];
  for (const [status, badge] of want) {
    const r = approvalRow(approval({ status }));
    assert.equal(r.badge, badge);
    sameWord(r.badge, r.statusWord);
  }
});

test("Imports: every import status gets a badge with the same word", () => {
  const rec = (status: string, counts: Record<string, unknown> = {}, errors: unknown[] = []) => importRowView({ id: "i1", source: "whatsapp", status, counts, errors, createdAt: "2026-03-01T00:00:00Z" });
  const cases: [ReturnType<typeof rec>, BadgeKind][] = [
    [rec("needs_answer"), "import_needs_answer"],
    [rec("refused"), "import_not_imported"],
    [rec("pending"), "import_pending"],
    [rec("processing"), "import_in_progress"],
    [rec("done"), "import_finished"],
    [rec("done", { failed: 2 }), "import_finished_problems"],
    [rec("failed"), "import_stopped"],
    [rec("odd"), "import_unknown"],
  ];
  for (const [row, badge] of cases) {
    assert.equal(row.badge, badge);
    sameWord(row.badge, row.statusWord);
  }
});

test("People and Pipeline: the consent badge says the same as the consent words", () => {
  const facts = (over: Partial<NextActionFacts>): NextActionFacts => ({
    status: "active", withdrawnAt: null, hasFollowUpBasis: true, awaitingMyReply: false, promiseDueDates: [], hotEventTimes: [], opportunity: null,
    saidNo: false, isMinor: false, lastRevivedAt: null, ...over,
  });
  for (const f of [facts({}), facts({ hasFollowUpBasis: false }), facts({ status: "withdrawn" }), facts({ status: "erased" })]) sameWord(consentBadge(f), consentLabel(f));
});

test("Review: a fact reads as treated as true or needs review; items without one as held back or unreadable", () => {
  const rec = (over: Partial<ReviewRecord> = {}): ReviewRecord => ({
    id: "r1", importId: "imp", importSource: "whatsapp", reason: "low_confidence", detail: "Check it",
    fact: { kind: "phone", value: "+91 99999 01234", quote: "+91 99999 01234", confidence: "low", status: "proposed" }, ...over,
  });
  assert.equal(reviewRow(rec()).badge, "needs_review");
  assert.equal(reviewRow(rec({ fact: { kind: "name", value: "Asha", quote: null, confidence: "high", status: "proposed" } })).badge, "fact_trusted");
  assert.equal(reviewRow(rec({ reason: "flagged_source", fact: null })).badge, "held_back");
  assert.equal(reviewRow(rec({ reason: "extraction_refused", fact: null })).badge, "unreadable");
  const person = { id: "p", name: "Asha", organisation: null, emails: [], phones: [], facts: [], mentionOnly: false } as never;
  assert.equal(duplicateRow({ proposalId: "prop_1", rule: "same_name", value: "Asha", people: [person, person] }).badge, "possible_duplicate");
});
