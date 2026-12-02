// Task 16.3, migration 0021: drafts, facts and stall reasons store `simulated` from the port that wrote them (CR1-R14.1,
// AC-R34.15, AC-R13.1). A Simulator-written draft and fact store true; the same writes through a port that is not a Simulator
// store false. SKIPPED unless AP_TEST_DATABASE_URL is set (migrations through 0021 applied).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createGateway, type Gateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import type { AiTextPort } from "../../src/platform/ports/index.ts";
import { signInAsPersona } from "../../src/modules/demo/index.ts";
import { createPgDemoStore } from "../../src/modules/demo/pg-store.ts";
import { createPgRevivalStore } from "../../src/job-deps.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { createConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createDraftService } from "../../src/modules/drafts/index.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { createPgPersonDirectory } from "../../src/modules/identity/pg-store.ts";
import { createRevivalEngine, type Opportunity } from "../../src/modules/revival/index.ts";
import { createPgOpportunityStore } from "../../src/modules/revival/pg-store.ts";
import { createPipeline, type PipelineDeps } from "../../src/modules/extract/pipeline/index.ts";
import { createPgFactStore, createPgReviewQueue } from "../../src/modules/extract/pipeline/pg-store.ts";
import { createPgFollowThroughPort } from "../../src/modules/imports/conversation-store.ts";
import { importFacts } from "../../src/modules/imports/pg-store.ts";
import { loadApprovals } from "../../src/views/approvals-store.ts";
import { loadRevivalData } from "../../src/views/revival-store.ts";
import { asRole, openPool, skip, type Pool } from "./pg-helpers.ts";

const MASTER = "test-master-key-not-a-secret-0123456789";
const as = (pool: Pool, role: string): Pick<TxClient, "query"> => ({ query: (sql, params) => asRole(pool, role, null, (q) => q(sql, params as unknown[])) as never });

/** A port that is not a Simulator: it answers like a live model, with a fixed output per purpose. */
const livePort = (outputs: Record<string, unknown>): AiTextPort => ({ kind: "live", generate: async (req) => ({ output: outputs[req.purpose] ?? { facts: [] }, tokens: 10 }) });

async function gatewayOn(text: AiTextPort, purposes: string[]): Promise<Gateway> {
  const loaded = Object.fromEntries(await Promise.all(purposes.map(async (p) => [p, await loadPurpose("prompts", p)] as const)));
  return createGateway({ text, purposes: loaded, budget: { reserve: async () => true, adjust: async () => undefined }, dailyTokenBudget: 1_000_000, record: async () => {}, clockMs: () => 0 });
}

const flagOf = async (pool: Pool, ws: string, table: "drafts" | "facts", id: string): Promise<unknown> =>
  (await asRole(pool, "ap_app", ws, (q) => q(`SELECT simulated FROM ${table} WHERE workspace_id = $1::uuid AND id = $2::uuid`, [ws, id]))).rows[0]?.simulated;

test("a Simulator-written revival draft stores simulated = true, a live-port draft false, and the desk reads both", { skip }, async () => {
  const app = await openPool("ap_app");
  try {
    const client = createPgTx(app as unknown as PgPool).client;
    const s = await signInAsPersona(createPgDemoStore(client, as(app, "ap_web_login"), { masterKey: MASTER }), "owner", { masterKey: MASTER });
    const ws = s.plan.workspace.id;
    const ctx = { workspaceId: ws, clockOffsetDays: 0 };
    // The copy also holds the dashboard cases' deals (CR1-R49.1), so the stalled deal is picked by its person.
    const kabir = String((await asRole(app, "ap_app", ws, (q) => q("SELECT id FROM people WHERE display_name = 'Kabir Mehta'"))).rows[0]?.id);
    const opp = (await createPgRevivalStore(client).listOpen(ws)).find((o) => o.personId === kabir);
    assert.ok(opp, "the owner copy has the seeded stalled deal");

    const consent = createPgConsentStore(client);
    const gate = createConsentGate({ store: consent });
    const people = createPgPersonDirectory(client);
    const drafts = createDraftService({ gate, store: createPgDraftStore(client), people, consent, senderIdentity: async () => "Sharma Educational Supplies", receiptLink: async () => "https://example.test/c/r/demo" });
    const revive = async (gateway: Gateway) => {
      const r = await createRevivalEngine({ gateway, gate, drafts, people }).draftRevival(
        { opportunity: opp as Opportunity, stallReason: "went_quiet_after_price", channel: "email", reasonNow: "Our new term prices start next month.", facts: [], threadId: null, saidNo: false, isMinor: false, lastRevivedAt: null },
        ctx,
      );
      assert.ok(r.ok, r.ok ? "" : r.reason);
      return r.ok ? r.draft.id : "";
    };
    const simulated = await revive(await gatewayOn(new SimulatorText(), ["revival_draft"]));
    const live = await revive(await gatewayOn(livePort({ revival_draft: { body: "Hello, our new term prices start next month. Would a short call suit you?", evidence_refs: ["context:now"] } }), ["revival_draft"]));

    assert.equal(await flagOf(app, ws, "drafts", simulated), true);
    assert.equal(await flagOf(app, ws, "drafts", live), false);
    assert.equal((await createPgDraftStore(client).get(ws, simulated))?.simulated, true, "the DraftStore reads the flag back");
    const desk = new Map((await loadApprovals(client, ws)).map((r) => [r.draft.id, r.draft.simulated]));
    assert.deepEqual([desk.get(simulated), desk.get(live)], [true, false]);

    // The seeded stall reason is the Simulator's reading, so it is flagged; a reading saved from a live port clears the flag.
    assert.ok((await loadRevivalData(client, ws)).stallSimulated?.has(opp.id));
    await createPgOpportunityStore(client).saveAssessment(ws, opp.id, { stallReason: "went_quiet_after_price", revivalScore: 82, stallReasonSimulated: false });
    assert.equal((await loadRevivalData(client, ws)).stallSimulated?.has(opp.id), false);
    await createPgOpportunityStore(client).saveAssessment(ws, opp.id, { stallReason: "went_quiet_after_price", revivalScore: 82, stallReasonSimulated: true });
    assert.equal((await loadRevivalData(client, ws)).stallSimulated?.has(opp.id), true);

    // A promise_due fact keeps the flag of the promise it came from.
    const dueSim = randomUUID(), dueLive = randomUUID();
    await createPgFollowThroughPort(client).savePromiseDues(ws, [
      { id: dueSim, personId: opp.personId, importId: "imp-due", sourceId: "s1", due: "2026-12-05", quote: "I will send it by Friday", simulated: true },
      { id: dueLive, personId: opp.personId, importId: "imp-due", sourceId: "s1", due: "2026-12-06", quote: "I will call on Saturday", simulated: false },
    ]);
    assert.equal(await flagOf(app, ws, "facts", dueSim), true);
    assert.equal(await flagOf(app, ws, "facts", dueLive), false);
  } finally {
    await app.end();
  }
});

test("a Simulator-extracted fact stores simulated = true; a live-port fact and a fact read by a fixed rule store false", { skip }, async () => {
  const app = await openPool("ap_app");
  try {
    const client = createPgTx(app as unknown as PgPool).client;
    const ws = randomUUID();
    await asRole(app, "ap_app", ws, (q) => q("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, 'simulated flags', 'k1')", [ws]));
    const ctx = { workspaceId: ws, clockOffsetDays: 0 };
    const src = { id: "s1", text: "Asha from Example School: we need 200 notebooks before the term starts." };
    const need = { kind: "need", value: "200 notebooks", quote: "we need 200 notebooks", sourceId: "s1", confidence: "high" };
    const extract = async (gateway: Gateway, importId: string) => {
      const deps = {
        gateway,
        sources: { load: async () => ({ purpose: "chat_extract", sources: [src] }) },
        facts: createPgFactStore(client),
        review: createPgReviewQueue(client),
        sourceFacts: () => [{ kind: "organisation", value: "Example School", quote: "Example School", confidence: "high" as const }],
      } as unknown as PipelineDeps;
      await createPipeline(deps).extract(importId, ctx);
      const rows = (await asRole(app, "ap_app", ws, (q) => q("SELECT kind, simulated FROM facts WHERE workspace_id = $1::uuid AND import_ref = $2 ORDER BY kind", [ws, importId]))).rows;
      return Object.fromEntries(rows.map((r) => [String(r.kind), r.simulated]));
    };
    const simImport = randomUUID(), liveImport = randomUUID();
    assert.deepEqual(await extract(await gatewayOn(new SimulatorText({ chat_extract: { facts: [need] } }), ["chat_extract"]), simImport), { need: true, organisation: false });
    assert.deepEqual(await extract(await gatewayOn(livePort({ chat_extract: { facts: [need] } }), ["chat_extract"]), liveImport), { need: false, organisation: false });

    // The Import result reads the flag per fact, and accepted() maps it back for identity resolution.
    assert.deepEqual((await importFacts(client, ws, simImport)).map((f) => [f.kind, f.simulated]).sort(), [["need", true], ["organisation", false]]);
    const accepted = await createPgFactStore(client).accepted(ws);
    assert.ok(accepted.some((f) => f.kind === "need" && f.importId === simImport && f.simulated));
    assert.ok(accepted.some((f) => f.kind === "need" && f.importId === liveImport && !f.simulated));
  } finally {
    await app.end();
  }
});
