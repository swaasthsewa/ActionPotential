// AC-R10.1, AC-R10.2, AC-R10.3a, AC-R10.3b, AC-R10.4, AC-R10.5, AC-R10.6a, AC-R10.6b, AC-R10.6c; CR2-R10.3 (W1-C3: the budget refusal)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createRevivalEngine, detectStalled, revivalExclusion, score, stallReason, STALL_REASONS, wordCount,
  type Opportunity, type RevivalRequest,
} from "../../src/modules/revival/index.ts";
import { GatewayError, type Gateway, type PurposeInput } from "../../src/platform/ai-gateway/index.ts";
import { REASONS } from "../../prompts/stall_reason/schema.ts";
import { buildDrafts } from "./drafts-fakes.ts";
import { CTX, PERSON } from "./consent-fakes.ts";

const AT = new Date("2026-12-01T09:00:00.000Z");
const daysAgo = (n: number) => new Date(AT.getTime() - n * 86_400_000).toISOString();

const opp = (o: Partial<Opportunity> = {}): Opportunity => ({
  id: "o1", personId: PERSON, status: "open", stage: "quoted", lastInteractionAt: daysAgo(100), lastMessageFrom: "them",
  lastMessageClearNo: false, messageCount: 10, meetingCount: 1, valueQuoted: 50_000,
  recent: [{ id: "msg:1", text: "Can you do it for 40000?" }], ...o,
});

const factor = (s: ReturnType<typeof score>, name: string) => s.factors.find((f) => f.name === name)!.points;

test("the stall reason list matches the stall_reason purpose", () => {
  assert.deepEqual([...STALL_REASONS], [...REASONS]);
});

// detectStalled
test("detectStalled keeps open, quiet, not-a-clear-no Opportunities (AC-R10.1)", () => {
  const list = [
    opp({ id: "quiet", lastInteractionAt: daysAgo(46) }),
    opp({ id: "edge", lastInteractionAt: daysAgo(45) }),
    opp({ id: "recent", lastInteractionAt: daysAgo(10) }),
    opp({ id: "no", lastInteractionAt: daysAgo(90), lastMessageClearNo: true }),
    opp({ id: "won", lastInteractionAt: daysAgo(90), status: "won" }),
    opp({ id: "lost", lastInteractionAt: daysAgo(90), status: "lost" }),
    opp({ id: "bad", lastInteractionAt: "not a date" }),
  ];
  assert.deepEqual(detectStalled(list, CTX, 45, () => AT).map((o) => o.id), ["quiet"]);
});

test("detectStalled reads the Clock with the workspace offset and a custom window", () => {
  const o = opp({ lastInteractionAt: daysAgo(20) });
  assert.equal(detectStalled([o], CTX, 45, () => AT).length, 0);
  assert.equal(detectStalled([o], { ...CTX, clockOffsetDays: 30 }, 45, () => AT).length, 1);
  assert.equal(detectStalled([o], CTX, 10, () => AT).length, 1);
});

// stallReason
const gw = (run: Gateway["run"]): Gateway => ({ run, estimateBatchCost: () => null });

test("stallReason returns the reason with its quoting Evidence (AC-R10.2)", async () => {
  let seen: PurposeInput | null = null;
  const g = gw((async (purpose: string, input: PurposeInput) => {
    assert.equal(purpose, "stall_reason");
    seen = input;
    return { reason: "waiting_for_budget", quote: "after April", sourceId: "msg:1", confidence: "high" };
  }) as Gateway["run"]);
  const r = await stallReason(g, opp(), CTX);
  assert.deepEqual(r, { reason: "waiting_for_budget", evidence: { quote: "after April", sourceId: "msg:1" }, confidence: "high", simulated: false });
  assert.deepEqual(seen!.sources, opp().recent);
});

test("CR2-R10.3: a budget refusal carries the limit and its reset; other refusals carry none", async () => {
  const resetsAt = new Date("2026-03-11T00:00:00Z");
  for (const limit of ["daily", "plan_day", "plan_month"] as const) {
    const g = await engine({ out: new GatewayError("budget", `${limit} token budget would be exceeded`, { kind: "budget_refusal", limit, resetsAt }) });
    const r = await g.revival.draftRevival(req(), CTX);
    assert.equal(r.ok, false);
    assert.deepEqual(!r.ok ? r.budget : null, { kind: "budget_refusal", limit, resetsAt }, limit);
    assert.equal(g.b.draftRows.size, 0);
  }
  // A purpose cap is a budget rejection with no limit named: no BudgetRefusal travels.
  const cap = await engine({ out: new GatewayError("budget", "purpose budget 100 would be exceeded (needs 200)") });
  const r = await cap.revival.draftRevival(req(), CTX);
  assert.equal(!r.ok && r.budget, undefined);
  const guard = await engine({ out: new GatewayError("guard", "draft cites no confirmed fact") });
  const r2 = await guard.revival.draftRevival(req(), CTX);
  assert.equal(!r2.ok && r2.budget, undefined);
});

test("stallReason falls back to unclear with no Evidence on a refusal, unclear or an unknown reason", async () => {
  const unclear = { reason: "unclear", evidence: null, confidence: "low", simulated: false };
  const refusing = gw((async () => { throw new GatewayError("evidence", "quote not found"); }) as Gateway["run"]);
  assert.deepEqual(await stallReason(refusing, opp(), CTX), unclear);
  const said = gw((async () => ({ reason: "unclear", quote: "x", sourceId: "msg:1", confidence: "low" })) as Gateway["run"]);
  assert.deepEqual(await stallReason(said, opp(), CTX), unclear);
  const odd = gw((async () => ({ reason: "they hate us", quote: "x", sourceId: "msg:1", confidence: "high" })) as Gateway["run"]);
  assert.deepEqual(await stallReason(odd, opp(), CTX), unclear);
  const broken = gw((async () => { throw new TypeError("bug"); }) as Gateway["run"]);
  await assert.rejects(stallReason(broken, opp(), CTX), /bug/);
});

// score
test("score is a whole number from 0 to 100 and factors add up to it (AC-R10.3a)", () => {
  const best = opp({ messageCount: 40, meetingCount: 5, stage: "negotiating", valueQuoted: 5_000_000, lastInteractionAt: daysAgo(100) });
  const s = score(best, "waiting_for_budget", AT);
  assert.equal(s.score, 100);
  assert.equal(s.zeroReason, null);
  const worst = score(opp({ messageCount: 0, meetingCount: 0, stage: "new", valueQuoted: null, lastMessageFrom: "us", lastInteractionAt: daysAgo(0) }), "unclear", AT);
  assert.ok(worst.score >= 0 && worst.score < 15);
  const mid = score(opp(), "timing", AT);
  assert.equal(mid.score, Math.round(mid.factors.reduce((a, f) => a + f.points, 0)));
  for (const f of mid.factors) assert.ok(f.points >= 0 && f.points <= f.max, f.name);
});

test("each scoring factor moves the score the right way", () => {
  const base = score(opp(), "went_quiet_after_price", AT);
  // depth
  assert.ok(factor(score(opp({ messageCount: 20 }), "went_quiet_after_price", AT), "depth") > factor(base, "depth"));
  assert.ok(factor(score(opp({ meetingCount: 3 }), "went_quiet_after_price", AT), "depth") > factor(base, "depth"));
  // stage
  const stages = (["new", "contacted", "quoted", "negotiating"] as const).map((stage) => factor(score(opp({ stage }), "unclear", AT), "stage"));
  assert.deepEqual([...stages].sort((a, b) => a - b), stages);
  assert.ok(stages[3]! > stages[0]!);
  // who went quiet: higher when the business went quiet (their last message unanswered)
  assert.ok(factor(score(opp({ lastMessageFrom: "them" }), "unclear", AT), "who_went_quiet") > factor(score(opp({ lastMessageFrom: "us" }), "unclear", AT), "who_went_quiet"));
  // stall reason: budget, timing and our silence beat the others
  const pts = (r: (typeof STALL_REASONS)[number]) => factor(score(opp(), r, AT), "stall_reason");
  for (const high of ["waiting_for_budget", "timing", "our_follow_up_stopped", "question_unanswered"] as const) {
    for (const low of ["went_quiet_after_price", "decision_maker_changed", "unclear"] as const) assert.ok(pts(high) > pts(low), `${high} > ${low}`);
  }
  // value quoted
  assert.ok(factor(score(opp({ valueQuoted: 500_000 }), "unclear", AT), "value_quoted") > factor(score(opp({ valueQuoted: 5_000 }), "unclear", AT), "value_quoted"));
  assert.equal(factor(score(opp({ valueQuoted: null }), "unclear", AT), "value_quoted"), 0);
});

test("time since last interaction is best between 60 and 365 days (AC-R10.3a)", () => {
  const at = (d: number) => factor(score(opp({ lastInteractionAt: daysAgo(d) }), "unclear", AT), "time_since_last");
  assert.equal(at(60), at(200));
  assert.equal(at(200), at(365));
  assert.ok(at(10) < at(60));
  assert.ok(at(500) < at(365));
  assert.ok(at(2000) > 0 && at(2000) <= at(500));
});

test("the score is 0 for 'chose another option' or a clear no, whatever the other factors (AC-R10.3b)", () => {
  const strong = { messageCount: 40, meetingCount: 5, stage: "negotiating" as const, valueQuoted: 5_000_000 };
  const chose = score(opp(strong), "chose_another_option", AT);
  assert.equal(chose.score, 0);
  assert.equal(chose.zeroReason, "They chose another option");
  const no = score(opp({ ...strong, lastMessageClearNo: true }), "waiting_for_budget", AT);
  assert.equal(no.score, 0);
  assert.equal(no.zeroReason, "Their last message was a clear no");
  assert.ok(score(opp(strong), "waiting_for_budget", AT).score > 0);
  assert.ok(chose.factors.length === 6);
});

// draftRevival
const FACTS = [{ id: "fact:1", text: "We spoke in March about the classroom projectors, quoted 50000." }];
const BODY = "We spoke in March about the classroom projectors. A new batch arrives next week. Would a short call on Thursday suit you? If not, just say no and I will not follow up.";

async function engine(opts: { out?: unknown; gate?: boolean; channel?: "email" | "whatsapp" } = {}) {
  const b = buildDrafts({ at: AT.toISOString() });
  if (opts.gate !== false) {
    await b.recorder.recordSelfQr({ personId: PERSON, noticeVersion: "v1", personal: { email: "asha@example.com" }, ticks: [{ purpose: "follow_up", channel: "whatsapp" }, { purpose: "follow_up", channel: "email" }] }, CTX);
  }
  const calls: { purpose: string; input: PurposeInput }[] = [];
  const g = gw((async (purpose: string, input: PurposeInput) => {
    calls.push({ purpose, input });
    if (opts.out instanceof Error) throw opts.out;
    return opts.out ?? { body: BODY, evidence_refs: ["fact:1"] };
  }) as Gateway["run"]);
  const revival = createRevivalEngine({ gateway: g, gate: b.gate, drafts: b.drafts, people: b.people, system: b.system });
  return { b, calls, revival };
}

const req = (r: Partial<RevivalRequest> = {}): RevivalRequest => ({
  opportunity: opp(), stallReason: "waiting_for_budget", channel: "whatsapp", reasonNow: "A new batch arrives next week",
  facts: FACTS, threadId: null, saidNo: false, isMinor: false, lastRevivedAt: null, ...r,
});

test("a revival goes through revival_draft and the DraftService with the stop line after the body (AC-R10.4, AC-R10.6a)", async () => {
  const { b, calls, revival } = await engine();
  const r = await revival.draftRevival(req(), CTX);
  assert.ok(r.ok);
  assert.equal(r.draft.status, "waiting");
  assert.equal(r.draft.purpose, "follow_up");
  assert.deepEqual(r.draft.evidenceRefs, ["fact:1"]);
  assert.ok(r.draft.body.startsWith(BODY));
  assert.match(r.draft.body.slice(BODY.length), /To stop further messages, open your receipt and withdraw: /);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.purpose, "revival_draft");
  const ids = calls[0]!.input.sources.map((s) => s.id);
  assert.ok(ids.includes("fact:1") && ids.includes("context:stall") && ids.includes("context:now"));
  assert.equal(b.draftRows.size, 1);
});

test("70 words pass and 71 are refused; the stop line is not counted (AC-R10.6a)", async () => {
  // Words without digits: composeDraft's number check would refuse "w0" … "w69", which no source holds (CR2-R9.3).
  const words = (n: number) => Array.from({ length: n }, (_, i) => `w${String.fromCharCode(97 + (i % 26))}`).join(" ");
  const ok = await engine({ out: { body: words(70), evidence_refs: ["fact:1"] } });
  const r = await ok.revival.draftRevival(req(), CTX);
  assert.ok(r.ok);
  assert.ok(wordCount(r.draft.body) > 70, "the stop line follows the 70 words");
  const long = await engine({ out: { body: words(71), evidence_refs: ["fact:1"] } });
  const bad = await long.revival.draftRevival(req(), CTX);
  assert.equal(bad.ok, false);
  assert.match(!bad.ok ? bad.reason : "", /longer than 70 words/);
  assert.equal(long.b.draftRows.size, 0);
});

test('"Re:" is allowed only on a real thread (AC-R10.6c)', async () => {
  const out = { body: `Re: ${BODY}`, evidence_refs: ["fact:1"] };
  const none = await engine({ out });
  const refused = await none.revival.draftRevival(req(), CTX);
  assert.equal(refused.ok, false);
  assert.match(!refused.ok ? refused.reason : "", /"Re:" without a real thread/);
  assert.equal(none.b.draftRows.size, 0);

  const real = await engine({ out, channel: "email" });
  const ok = await real.revival.draftRevival(req({ channel: "email", threadId: "t9", threadSubject: "Projector quote" }), CTX);
  assert.ok(ok.ok);
  assert.equal(ok.draft.subject, "Re: Projector quote");
  assert.ok(real.calls[0]!.input.sources.some((s) => s.id === "thread:t9"));
});

test("an email with no real thread gets no Re: subject, and a thread subject already starting with Re: is not doubled", async () => {
  const a = await engine();
  const r1 = await a.revival.draftRevival(req({ channel: "email" }), CTX);
  assert.ok(r1.ok);
  assert.ok(!/^re:/i.test(r1.draft.subject ?? ""));
  assert.ok(!a.calls[0]!.input.sources.some((s) => s.id.startsWith("thread:")));
  const b = await engine();
  const r2 = await b.revival.draftRevival(req({ channel: "email", threadId: "t1", threadSubject: "RE: Quote" }), CTX);
  assert.ok(r2.ok);
  assert.equal(r2.draft.subject, "Re: Quote");
});

async function refusal(r: Partial<RevivalRequest>, setup?: (e: Awaited<ReturnType<typeof engine>>) => void | Promise<void>, o: Parameters<typeof engine>[0] = {}) {
  const e = await engine(o);
  await setup?.(e);
  const res = await e.revival.draftRevival(req(r), CTX);
  assert.equal(res.ok, false);
  assert.equal(e.calls.length, 0, "no model call for a refused revival");
  assert.equal(e.b.draftRows.size, 0, "no draft for a refused revival");
  return !res.ok ? res.reason : "";
}

test("refuses a Person who said no (AC-R10.5)", async () => {
  assert.match(await refusal({ saidNo: true }), /They said no/);
});

test("refuses a Person who withdrew or was erased (AC-R10.5)", async () => {
  assert.match(await refusal({}, (e) => void (e.b.peopleRows.get(PERSON)!.status = "withdrawn")), /They withdrew/);
  assert.match(await refusal({}, (e) => void (e.b.peopleRows.get(PERSON)!.status = "erased")), /erased/);
});

test("refuses a Person with no Basis, or when the gate fails (AC-R10.5)", async () => {
  assert.match(await refusal({}, undefined, { gate: false }), /No basis to contact them: no consent receipt for this purpose/);
  const e = await engine();
  const failing = createRevivalEngine({ gateway: gw((async () => { throw new Error("must not run"); }) as Gateway["run"]), gate: { allow: async () => { throw new Error("db down"); } }, drafts: e.b.drafts, people: e.b.people, system: e.b.system });
  const r = await failing.draftRevival(req(), CTX);
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.reason : "", /consent could not be checked/);
});

test("refuses after the Person withdrew through the consent ledger (AC-R10.5)", async () => {
  const reason = await refusal({}, async (e) => {
    await e.b.recorder.recordWithdrawal({ personId: PERSON, purpose: "follow_up", actor: "person" }, CTX);
  });
  assert.match(reason, /No basis to contact them: consent was withdrawn/);
});

test("refuses a Person flagged as a minor (AC-R10.5)", async () => {
  assert.match(await refusal({ isMinor: true }), /minor/);
});

test("refuses a revival within 90 days and allows one at 90 days (AC-R10.5)", async () => {
  assert.match(await refusal({ lastRevivedAt: daysAgo(89) }), /revived in the last 90 days/);
  assert.match(await refusal({ lastRevivedAt: "garbage" }), /revived in the last 90 days/);
  const e = await engine();
  const ok = await e.revival.draftRevival(req({ lastRevivedAt: daysAgo(90) }), CTX);
  assert.ok(ok.ok);
});

test("a gateway refusal or an empty body gives a reason and no draft", async () => {
  const g = await engine({ out: new GatewayError("guard", "draft cites no confirmed fact") });
  const r = await g.revival.draftRevival(req(), CTX);
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.reason : "", /could not be written: ai gateway refused \(guard\)/);
  assert.equal(g.b.draftRows.size, 0);
  const empty = await engine({ out: { body: "   ", evidence_refs: ["fact:1"] } });
  const r2 = await empty.revival.draftRevival(req(), CTX);
  assert.equal(r2.ok, false);
  const bug = await engine({ out: new TypeError("bug") });
  await assert.rejects(bug.revival.draftRevival(req(), CTX), /bug/);
});

test("stallReason falls back to unclear with no Evidence when the quote or source id is empty or missing (AC-R10.2)", async () => {
  const unclear = { reason: "unclear", evidence: null, confidence: "low", simulated: false };
  for (const bad of [{ quote: "" }, { quote: "  " }, { sourceId: "" }, { quote: undefined }, { sourceId: undefined }]) {
    const g = gw((async () => ({ reason: "timing", quote: "after April", sourceId: "msg:1", confidence: "high", ...bad })) as Gateway["run"]);
    assert.deepEqual(await stallReason(g, opp(), CTX), unclear, JSON.stringify(bad));
  }
});

test("refuses with a reason, without throwing, for an unknown Person", async () => {
  const reason = await refusal({}, (e) => void e.b.peopleRows.delete(PERSON));
  assert.match(reason, /could not be found/);
});

test("revivalExclusion names the cause once for both callers (AC-R10.5)", () => {
  const f = { saidNo: false, isMinor: false, lastRevivedAt: null };
  assert.equal(revivalExclusion(f, AT), null);
  assert.equal(revivalExclusion({ ...f, saidNo: true, isMinor: true }, AT), "said_no");
  assert.equal(revivalExclusion({ ...f, isMinor: true }, AT), "minor");
  assert.equal(revivalExclusion({ ...f, lastRevivedAt: daysAgo(89) }, AT), "cooldown");
  assert.equal(revivalExclusion({ ...f, lastRevivedAt: daysAgo(90) }, AT), null);
  assert.equal(revivalExclusion({ ...f, lastRevivedAt: "not a date" }, AT), "cooldown");
});
