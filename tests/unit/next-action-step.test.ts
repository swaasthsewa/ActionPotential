// The Next_Action_Engine attached to the shared pipeline (task 23.1): one open next action per Person, upserted, times from
// the Clock. AC-R9.2, AC-R9.2.1 to AC-R9.2.7, AC-R32.5, AC-R36.8
import { test } from "node:test";
import assert from "node:assert/strict";
import { createInMemoryNextActionStore, createNextActionStep, nextActionRow } from "../../src/modules/next-action/step.ts";
import { createPgNextActionStore } from "../../src/modules/next-action/pg-store.ts";
import type { NextActionFacts } from "../../src/modules/next-action/index.ts";
import { identityUuid } from "../../src/modules/identity/pg-store.ts";
import { buildJobDeps, uuidGate } from "../../src/job-deps.ts";
import { readFileSync } from "node:fs";

const WS = "11111111-1111-4111-8111-111111111111";
const CTX = { workspaceId: WS, clockOffsetDays: 0 };
const AT = new Date("2026-12-01T20:00:00.000Z");
const base: NextActionFacts = { status: "active", withdrawnAt: null, hasFollowUpBasis: true, awaitingMyReply: false, promiseDueDates: [], hotEventTimes: [], opportunity: null, saidNo: false, isMinor: false, lastRevivedAt: null };

test("each rule gives its row; a due time is stored as the local date (AC-R9.2.1 to AC-R9.2.7)", () => {
  assert.deepEqual(nextActionRow("p", { ...base, status: "withdrawn", withdrawnAt: "2026-11-30T20:00:00.000Z" }, AT), { personId: "p", kind: "no_contact", reason: "They withdrew on 2026-12-01", dueOn: null });
  assert.deepEqual(nextActionRow("p", { ...base, hasFollowUpBasis: false }, AT), { personId: "p", kind: "review", reason: "No basis to contact yet: ask first", dueOn: null });
  // 20:00 UTC is already the next day in India.
  assert.deepEqual(nextActionRow("p", { ...base, awaitingMyReply: true }, AT), { personId: "p", kind: "follow_up", reason: "You owe them a reply", dueOn: "2026-12-02" });
  assert.deepEqual(nextActionRow("p", { ...base, awaitingMyReply: true }, AT, 0).dueOn, "2026-12-01");
  assert.deepEqual(nextActionRow("p", { ...base, promiseDueDates: ["2026-11-20"] }, AT), { personId: "p", kind: "follow_up", reason: "You made a promise that is due", dueOn: "2026-11-20" });
  assert.equal(nextActionRow("p", base, AT).kind, "nurture");
});

test("the step maps pipeline ids to people rows, uses the Clock, and keeps one open action per Person when run again", async () => {
  const p1 = identityUuid(WS, "p_a");
  const p2 = identityUuid(WS, "p_b");
  const facts = new Map<string, NextActionFacts>([
    [p1, { ...base, awaitingMyReply: true }],
    [p2, { ...base, hasFollowUpBasis: false }],
  ]);
  const store = createInMemoryNextActionStore(facts);
  const step = createNextActionStep({ store, system: () => AT });
  await step([{ personId: "p_a" }, { personId: "p_b" }, { personId: "p_missing" }], CTX);
  assert.deepEqual(store.open(WS).map((r) => [r.personId, r.kind]), [[p1, "follow_up"], [p2, "review"]]);
  // The reply was sent: the next run replaces the open action instead of adding one.
  facts.set(p1, { ...base });
  await step([{ personId: "p_a" }], CTX);
  assert.deepEqual(store.open(WS).map((r) => [r.personId, r.kind]), [[p1, "nurture"], [p2, "review"]]);
  // A workspace clock offset moves the time the rules see.
  const later = createInMemoryNextActionStore(new Map([[p1, { ...base, promiseDueDates: ["2026-12-05"] }]]));
  await createNextActionStep({ store: later, system: () => AT })([{ personId: "p_a" }], { workspaceId: WS, clockOffsetDays: 10 });
  assert.equal(later.open(WS)[0].kind, "follow_up");
});

test("the Postgres store upserts on the one-open-action index from migration 0020", async () => {
  const sql: { s: string; p: unknown[] }[] = [];
  const client = { query: async (s: string, p: unknown[] = []) => (sql.push({ s, p }), { rows: [], rowCount: 1 }) };
  await createPgNextActionStore(client).saveOpen(WS, { personId: identityUuid(WS, "p_a"), kind: "follow_up", reason: "You owe them a reply", dueOn: "2026-12-02" });
  const insert = sql.find((x) => x.s.includes("INSERT INTO next_actions"));
  assert.ok(insert);
  assert.match(insert.s, /ON CONFLICT \(workspace_id, person_id\) WHERE status = 'open'\s+DO UPDATE/);
  assert.deepEqual(insert.p, [WS, identityUuid(WS, "p_a"), "follow_up", "2026-12-02", "You owe them a reply"]);
  const migration = readFileSync("db/migrations/0020_import_interactions.sql", "utf8");
  assert.match(migration, /CREATE UNIQUE INDEX next_actions_one_open_idx ON next_actions \(workspace_id, person_id\) WHERE status = 'open'/);
});

test("the Worker pipeline has the next-action hook, the follow-through step and the contact rules attached", () => {
  const client = { query: async () => ({ rows: [], rowCount: 0 }) };
  const d = buildJobDeps({ client, storage: () => undefined, masterKey: "m".repeat(32) }).pipeline;
  assert.equal(typeof d.hooks?.nextAction, "function");
  assert.equal(typeof d.afterResolve, "function");
  assert.equal(typeof d.sourceFacts, "function");
});

test("the gate is asked with the person's row id, so receipts recorded for people.id are found", async () => {
  const seen: string[] = [];
  const gate = uuidGate({ allow: async (a) => (seen.push(a.personId), { allowed: true }) });
  await gate.allow({ personId: "p_abc", purpose: "follow_up", channel: "email" }, CTX);
  await gate.allow({ personId: identityUuid(WS, "p_abc"), purpose: "follow_up", channel: "email" }, CTX);
  assert.deepEqual(seen, [identityUuid(WS, "p_abc"), identityUuid(WS, "p_abc")]);
});
