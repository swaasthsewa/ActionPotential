// Review_Queue actions (task 17.4). AC-R7.1, AC-R7.2, AC-R7.3, AC-R7.4, AC-R8.3, AC-R33.9.
// The view logic, the reviewed merge in the Identity_Resolver, and the Postgres action store against a recording fake client
// (no database; the Postgres run is in pg-review-capture.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acceptAllView,
  duplicateRecords,
  duplicateRow,
  REVIEW_DONE,
  REVIEW_ERRORS,
  reviewAction,
  reviewDoneMessage,
  reviewErrorMessage,
  reviewPageView,
  reviewRow,
  type ReviewActionStore,
  type ReviewOutcome,
  type ReviewRecord,
} from "../../src/views/review.ts";
import { applyReviewedMerge, createIdentityResolver, createInMemoryIdentityStore, type IdentityPerson, type IdentityState } from "../../src/modules/identity/index.ts";
import { createPgReviewActionStore } from "../../src/views/review-actions-store.ts";
import { ACCEPTED_SQL } from "../../src/modules/extract/pipeline/pg-store.ts";
import { createPgTx } from "../../src/platform/tenancy/pg-tx.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const ITEM = "33333333-3333-4333-8333-333333333333";
const FACT = "44444444-4444-4444-8444-444444444444";
const CTX = { workspaceId: WS, clockOffsetDays: 0 };

// ---------- view ----------

const rec = (over: Partial<ReviewRecord> = {}): ReviewRecord => ({
  id: ITEM, importId: "imp1", importSource: "whatsapp", reason: "low_confidence", detail: "Check it",
  fact: { kind: "phone", value: "+91 99999 01234", quote: "call 99999 01234", confidence: "low", status: "proposed" }, ...over,
});

test("a row with a Fact offers confirm, edit and reject; one without offers dismiss only (AC-R7.2)", () => {
  assert.deepEqual(reviewRow(rec()).actions, { confirm: true, edit: true, reject: true, rejectLabel: "Reject" });
  assert.deepEqual(reviewRow(rec({ reason: "flagged_source", fact: null })).actions, { confirm: false, edit: false, reject: true, rejectLabel: "Dismiss" });
});

const person = (id: string, name: string, over: Partial<IdentityPerson> = {}): IdentityPerson => ({
  id, name, organisation: "Lakshmi Schools", emails: [], phones: [], facts: [], sourceItemIds: [id.slice(2)], ...over,
});
const STATE: IdentityState = {
  people: [person("p_s1", "Asha Rao", { emails: ["info@lakshmi.example.com"] }), person("p_s2", "Asha Rao", { phones: ["+919999901234"] }), person("p_s3", "Ravi")],
  merges: [],
  proposals: [
    { id: "prop_name_organisation_asha rao|lakshmi schools_p_s1_p_s2", personIds: ["p_s1", "p_s2"], rule: "name_organisation", value: "asha rao|lakshmi schools" },
    { id: "prop_role_email_x_p_s1_p_gone", personIds: ["p_s1", "p_gone"], rule: "role_email", value: "info@lakshmi.example.com" },
  ],
};

test("possible duplicates list open proposals with both people and the shared value as Evidence (AC-R7.1, AC-R7.2)", () => {
  const recs = duplicateRecords(STATE, new Set());
  assert.equal(recs.length, 1, "a proposal naming a person who is gone is not listed");
  const row = duplicateRow(recs[0]!);
  assert.equal(row.reasonLabel, "These may be the same person");
  assert.equal(row.evidence, "asha rao at lakshmi schools");
  assert.deepEqual(row.people.map((p) => p.name), ["Asha Rao", "Asha Rao"]);
  assert.deepEqual(row.people[1].lines, ["Lakshmi Schools", "+919999901234"]);
  assert.equal(duplicateRecords(STATE, new Set([recs[0]!.proposalId])).length, 0, "a decided proposal stays hidden");
});

test("accept all is offered per import with a count, and counts towards a ready page (AC-R7.3)", () => {
  assert.deepEqual(acceptAllView({ importId: "imp1", importSource: "mbox", count: 3 }), {
    importId: "imp1",
    sentence: "Mailbox file: 3 high-confidence details not yet confirmed.",
    buttonLabel: "Accept all 3",
  });
  const v = reviewPageView({ ok: true, records: [], duplicates: duplicateRecords(STATE, new Set()), acceptAll: [{ importId: "imp1", importSource: null, count: 0 }] });
  assert.equal(v.state, "ready");
  assert.equal(v.sentence, "1 item is waiting for your review");
  assert.equal(v.acceptAll.length, 0, "an import with nothing to accept is not offered");
  assert.equal(reviewPageView({ ok: true, records: [], acceptAll: [{ importId: "i", importSource: null, count: 2 }] }).state, "ready");
  assert.deepEqual(reviewPageView({ ok: false }).duplicates, []);
});

test("notices and errors come from fixed tables only", () => {
  assert.equal(reviewErrorMessage("gone"), REVIEW_ERRORS.gone);
  assert.equal(reviewErrorMessage("<script>"), null);
  assert.equal(reviewErrorMessage("toString"), null);
  assert.equal(reviewDoneMessage("merged"), REVIEW_DONE.merged);
  assert.equal(reviewDoneMessage(undefined), null);
  for (const t of [...Object.values(REVIEW_ERRORS), ...Object.values(REVIEW_DONE)]) assert.doesNotMatch(t, /!/);
});

// ---------- reviewAction ----------

function fakeStore(result: ReviewOutcome = "done", accepted = 2) {
  const calls: unknown[][] = [];
  const rec = (name: string) => async (...args: unknown[]) => (calls.push([name, ...args.slice(0, -2)]), result);
  const store: ReviewActionStore = {
    confirm: rec("confirm"),
    edit: async (id, value) => (calls.push(["edit", id, value]), result),
    reject: rec("reject"),
    merge: rec("merge"),
    rejectDuplicate: rec("rejectDuplicate"),
    acceptAll: async (imp) => (calls.push(["acceptAll", imp]), accepted),
    sameMatch: rec("sameMatch"),
    keepMatch: rec("keepMatch"),
  };
  return { store, calls };
}
const deps = (store: ReviewActionStore, onError?: (e: unknown) => void) => ({ store, ctx: CTX, memberId: MEMBER, onError });

test("each action calls its store method and redirects with a fixed done code", async () => {
  const { store, calls } = fakeStore();
  const d = deps(store);
  assert.equal((await reviewAction(d, { action: "confirm", itemId: ITEM.toUpperCase() })).location, "/review?done=confirmed");
  assert.equal((await reviewAction(d, { action: "reject", itemId: ITEM })).location, "/review?done=rejected");
  assert.equal((await reviewAction(d, { action: "edit", itemId: ITEM, value: "  +91 99999   01235 " })).location, "/review?done=edited");
  assert.equal((await reviewAction(d, { action: "merge", proposalId: "prop_x_p_a_p_b" })).location, "/review?done=merged");
  assert.equal((await reviewAction(d, { action: "reject", proposalId: "prop_x_p_a_p_b" })).location, "/review?done=kept");
  assert.equal((await reviewAction(d, { action: "accept_all", importId: "0190a000-0000-7000-8000-000000000001" })).location, "/review?done=accepted");
  assert.deepEqual(calls, [
    ["confirm", ITEM],
    ["reject", ITEM],
    ["edit", ITEM, "+91 99999 01235"],
    ["merge", "prop_x_p_a_p_b"],
    ["rejectDuplicate", "prop_x_p_a_p_b"],
    ["acceptAll", "0190a000-0000-7000-8000-000000000001"],
  ]);
});

test("bad forms are refused before the store is called", async () => {
  const { store, calls } = fakeStore();
  const d = deps(store);
  for (const form of [
    {},
    { action: "delete", itemId: ITEM },
    { action: "confirm", itemId: "not-a-uuid" },
    { action: "confirm", itemId: ITEM + "' OR 1=1" },
    { action: "merge", proposalId: "other_thing" },
    { action: "accept_all", importId: "a b" },
    { action: "accept_all" },
  ]) {
    assert.equal((await reviewAction(d, form)).location, "/review?error=badForm", JSON.stringify(form));
  }
  assert.equal((await reviewAction(d, { action: "edit", itemId: ITEM, value: "   " })).location, "/review?error=emptyValue");
  assert.equal((await reviewAction(d, { action: "edit", itemId: ITEM, value: "x".repeat(501) })).location, "/review?error=tooLong");
  assert.equal(calls.length, 0);
});

test("store outcomes map to fixed errors, and a failure is reported and shown as unavailable", async () => {
  for (const [o, code] of [["gone", "gone"], ["decided", "decided"], ["no_fact", "noFact"]] as const) {
    assert.equal((await reviewAction(deps(fakeStore(o).store), { action: "confirm", itemId: ITEM })).location, `/review?error=${code}`);
  }
  assert.equal((await reviewAction(deps(fakeStore("done", 0).store), { action: "accept_all", importId: "imp1" })).location, "/review?error=noneToAccept");
  const seen: unknown[] = [];
  const broken = { ...fakeStore().store, confirm: async () => Promise.reject(new Error("db down")) };
  const r = await reviewAction(deps(broken, (e) => seen.push(e)), { action: "confirm", itemId: ITEM });
  assert.equal(r.location, "/review?error=unavailable");
  assert.equal(seen.length, 1);
});

// ---------- reviewed merge in the Identity_Resolver ----------

test("applyReviewedMerge joins the two people, keeps both snapshots and drops proposals naming the merged one (AC-R7.2, AC-R8.3)", () => {
  const before = structuredClone(STATE);
  const out = applyReviewedMerge(STATE, STATE.proposals[0]!.id, "2026-12-01T10:00:00.000Z");
  assert.ok(out);
  assert.deepEqual(STATE, before, "the input is not changed");
  assert.equal(out.merge.rule, "reviewed");
  assert.equal(out.merge.survivorId, "p_s1");
  assert.equal(out.merge.mergedId, "p_s2");
  assert.equal(out.merge.value, STATE.proposals[0]!.id);
  assert.deepEqual(out.merge.snapshot.merged, STATE.people[1]);
  assert.deepEqual(out.state.people.map((p) => p.id), ["p_s1", "p_s3"]);
  assert.deepEqual(out.state.people[0]!.phones, ["+919999901234"]);
  assert.deepEqual(out.state.people[0]!.sourceItemIds, ["s1", "s2"]);
  assert.deepEqual(out.state.proposals.map((p) => p.id), ["prop_role_email_x_p_s1_p_gone"]);
  assert.equal(applyReviewedMerge(STATE, "prop_missing", "2026-12-01T10:00:00.000Z"), null);
  assert.equal(applyReviewedMerge(STATE, "prop_role_email_x_p_s1_p_gone", "2026-12-01T10:00:00.000Z"), null);
});

test("a reviewed merge survives the next resolve, and undo restores both people", async () => {
  const store = createInMemoryIdentityStore();
  const resolver = createIdentityResolver({ store });
  const items = [
    { id: "s1", name: "Asha Rao", organisation: "Lakshmi Schools", email: "asha@lakshmi.example.com" },
    { id: "s2", name: "Asha Rao", organisation: "Lakshmi Schools", phone: "+91 99999 01234" },
  ];
  const first = await resolver.resolve(items, CTX);
  assert.equal(first.people.length, 2);
  assert.equal(first.proposals.length, 1);
  const merged = applyReviewedMerge(first, first.proposals[0]!.id, "2026-12-01T10:00:00.000Z")!;
  await store.save(WS, merged.state);
  const again = await resolver.resolve([...items, { id: "s3", name: "Ravi", email: "ravi@example.com" }], CTX);
  assert.deepEqual(again.people.map((p) => p.sourceItemIds), [["s1", "s2"], ["s3"]]);
  assert.deepEqual(again.merges.map((m) => [m.rule, m.status]), [["reviewed", "applied"]]);
  assert.equal(again.proposals.length, 0);
  await resolver.undoMerge(again.merges[0]!.id, CTX);
  const undone = await store.load(WS);
  assert.deepEqual(undone.people.map((p) => p.sourceItemIds), [["s1"], ["s2"], ["s3"]]);
  // An undone reviewed merge is carried as undone and not applied again.
  const later = await resolver.resolve(items, CTX);
  assert.equal(later.people.length, 2);
  assert.deepEqual(later.merges.map((m) => m.status), ["undone"]);
});

// ---------- Postgres action store, recording fake client ----------

type Call = { sql: string; params: unknown[] };
function fakePg(reply: (sql: string, params: unknown[]) => unknown) {
  const log: Call[] = [];
  const conn = {
    query: async (sql: string, params: unknown[] = []) => (log.push({ sql, params }), reply(sql, params) ?? { rows: [], rowCount: 0 }),
    release: () => {},
  };
  return { client: createPgTx({ connect: async () => conn }).client, log };
}
const tx = (log: Call[]) => log.map((c) => c.sql).filter((s) => s === "BEGIN" || s === "COMMIT" || s === "ROLLBACK");

const openItem = (over: Record<string, unknown> = {}) => (sql: string) =>
  sql.includes("FROM review_items ri") ? { rows: [{ import_ref: "imp1", resolution: null, fact_id: FACT, fact_status: "proposed", confidence_label: "low", ...over }] } : undefined;

test("confirm marks the Fact confirmed, closes the item, writes one masked audit row and enqueues identity resolution", async () => {
  const { client, log } = fakePg(openItem());
  assert.equal(await createPgReviewActionStore(client).confirm(ITEM, MEMBER, CTX), "done");
  assert.deepEqual(tx(log), ["BEGIN", "COMMIT"]);
  assert.ok(log.some((c) => /FOR UPDATE OF ri/.test(c.sql)));
  assert.ok(log.some((c) => c.sql.startsWith("UPDATE facts SET status = 'confirmed'") && c.params[1] === FACT));
  const close = log.find((c) => c.sql.startsWith("UPDATE review_items SET resolution"))!;
  assert.deepEqual([close.params[1], close.params[2], close.params[4]], [ITEM, "confirmed", MEMBER]);
  const audit = log.filter((c) => c.sql.startsWith("INSERT INTO audit_log"));
  assert.equal(audit.length, 1);
  assert.deepEqual([audit[0]!.params[2], audit[0]!.params[3], audit[0]!.params[4], audit[0]!.params[5]], [MEMBER, "review.confirm", "fact", FACT]);
  const job = log.find((c) => c.sql.startsWith("INSERT INTO jobs"))!;
  assert.equal(job.params[1], "pipeline_resolve");
  assert.equal(job.params[3], `pipeline_resolve:imp1:review:${ITEM}`, "its own key, so the import's first resolve job does not swallow it");
});

test("edit keeps the first value, stores the new one as JSON and leaves the value out of the audit row", async () => {
  const { client, log } = fakePg(openItem());
  assert.equal(await createPgReviewActionStore(client).edit(ITEM, "+91 99999 01235", MEMBER, CTX), "done");
  const upd = log.find((c) => c.sql.startsWith("UPDATE facts SET original_value = coalesce(original_value, value)"))!;
  assert.deepEqual(upd.params, [WS, FACT, JSON.stringify("+91 99999 01235")]);
  const audit = log.find((c) => c.sql.startsWith("INSERT INTO audit_log"))!;
  assert.ok(!JSON.stringify(audit.params).includes("01235"));
  assert.ok(log.some((c) => c.sql.startsWith("INSERT INTO jobs")));
});

test("reject marks the Fact rejected without a resolve job; an item with no Fact is closed alone", async () => {
  const a = fakePg(openItem());
  assert.equal(await createPgReviewActionStore(a.client).reject(ITEM, MEMBER, CTX), "done");
  assert.ok(a.log.some((c) => c.sql.startsWith("UPDATE facts SET status = 'rejected'")));
  assert.ok(!a.log.some((c) => c.sql.startsWith("INSERT INTO jobs")));
  const b = fakePg(openItem({ fact_id: null, fact_status: null, confidence_label: null }));
  assert.equal(await createPgReviewActionStore(b.client).reject(ITEM, MEMBER, CTX), "done");
  assert.ok(!b.log.some((c) => c.sql.startsWith("UPDATE facts")));
  assert.equal(b.log.find((c) => c.sql.startsWith("INSERT INTO audit_log"))!.params[4], "review_item");
  assert.equal(await createPgReviewActionStore(b.client).confirm(ITEM, MEMBER, CTX), "no_fact");
});

test("a missing or already decided item changes nothing", async () => {
  const gone = fakePg(() => undefined);
  assert.equal(await createPgReviewActionStore(gone.client).confirm(ITEM, MEMBER, CTX), "gone");
  const decided = fakePg(openItem({ resolution: "confirmed" }));
  assert.equal(await createPgReviewActionStore(decided.client).edit(ITEM, "x", MEMBER, CTX), "decided");
  for (const l of [gone.log, decided.log]) assert.ok(!l.some((c) => /^(UPDATE|INSERT)/.test(c.sql)));
});

test("accept all confirms the import's high-confidence proposed Facts in one statement and audits the count (AC-R7.3)", async () => {
  const { client, log } = fakePg((sql) => (sql.startsWith("UPDATE facts") ? { rows: [{ id: FACT }, { id: ITEM }] } : undefined));
  assert.equal(await createPgReviewActionStore(client).acceptAll("imp1", MEMBER, CTX), 2);
  const upd = log.find((c) => c.sql.startsWith("UPDATE facts"))!;
  assert.match(upd.sql, /confidence_label = 'high' AND status = 'proposed'/);
  assert.deepEqual(upd.params, [WS, "imp1"]);
  const audit = log.find((c) => c.sql.startsWith("INSERT INTO audit_log"))!;
  assert.equal(audit.params[3], "review.accept_all");
  assert.equal(JSON.parse(String(audit.params[7])).count, 2);
  const none = fakePg(() => undefined);
  assert.equal(await createPgReviewActionStore(none.client).acceptAll("imp1", MEMBER, CTX), 0);
  assert.ok(!none.log.some((c) => c.sql.startsWith("INSERT INTO audit_log")));
});

test("merge loads and saves the identity state in the same transaction and records the decision", async () => {
  const proposal = STATE.proposals[0]!;
  const { client, log } = fakePg((sql, params) => {
    if (sql.startsWith("SELECT value FROM facts") && params[1] === "identity_person") return { rows: STATE.people.map((p) => ({ value: p })) };
    if (sql.startsWith("SELECT value FROM facts") && params[1] === "identity_proposal") return { rows: [{ value: proposal }] };
    // Identity save now stores each person's organisation (CR1-R7.1): the fake answers the insert with a new id.
    if (sql.startsWith("INSERT INTO organisations")) return { rows: [{ id: "00000000-0000-4000-8000-0000000000a1" }] };
    return undefined;
  });
  assert.equal(await createPgReviewActionStore(client).merge(proposal.id, MEMBER, CTX), "done");
  assert.ok(log.some((c) => c.sql.startsWith("INSERT INTO organisations")), "the merged person's organisation is stored in the same transaction");
  assert.deepEqual(tx(log), ["BEGIN", "COMMIT"], "the identity store joined the action's transaction");
  assert.ok(log.some((c) => c.sql.includes("pg_advisory_xact_lock")));
  const merge = log.find((c) => c.sql.includes("INSERT INTO merges"))!;
  assert.equal(merge.params[4], "reviewed");
  const decision = log.find((c) => c.sql.includes("INSERT INTO review_items"))!;
  assert.deepEqual([decision.params[3], decision.params[4], decision.params[6]], [proposal.id, "merged", MEMBER]);
  const audit = log.find((c) => c.sql.startsWith("INSERT INTO audit_log"))!;
  assert.equal(audit.params[3], "review.merge");
  assert.ok(!String(audit.params[7]).includes("lakshmi"), "the proposal value stays out of the audit row");
});

test("keeping two people apart records the decision without touching identities; a missing proposal is gone", async () => {
  const proposal = STATE.proposals[0]!;
  const { client, log } = fakePg((sql, params) => (sql.startsWith("SELECT value FROM facts") && params[1] === "identity_proposal" ? { rows: [{ value: proposal }] } : undefined));
  assert.equal(await createPgReviewActionStore(client).rejectDuplicate(proposal.id, MEMBER, CTX), "done");
  assert.ok(!log.some((c) => c.sql.includes("INSERT INTO merges") || c.sql.startsWith("DELETE")));
  assert.equal(log.find((c) => c.sql.includes("INSERT INTO review_items"))!.params[4], "rejected");
  assert.equal(log.find((c) => c.sql.startsWith("INSERT INTO audit_log"))!.params[3], "review.keep_apart");
  const empty = fakePg(() => undefined);
  assert.equal(await createPgReviewActionStore(empty.client).merge(proposal.id, MEMBER, CTX), "gone");
  const decided = fakePg((sql) => (sql.startsWith("SELECT resolution FROM review_items") ? { rows: [{ resolution: "rejected" }] } : undefined));
  assert.equal(await createPgReviewActionStore(decided.client).merge(proposal.id, MEMBER, CTX), "decided");
});

test("identity resolution counts a confirmed low Fact and never a rejected one or an identity row (AC-R7.4)", () => {
  assert.equal(ACCEPTED_SQL, "confidence_label IS NOT NULL AND status <> 'rejected' AND (confidence_label <> 'low' OR status = 'confirmed')");
});
