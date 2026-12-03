// In-memory harness for the import flow and the shared pipeline run in-process: import store, Source_Items, the Simulator
// Gateway with the real prompts, identity, consent (fakes), the follow-through step and the next-action step.
import { createGateway } from "../../src/platform/ai-gateway/index.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { loadAllPurposes } from "../../src/live-gateway.ts";
import { isChatSource, type ImportRow, type ImportWriteStore, type NewSourceItem } from "../../src/modules/imports/index.ts";
import { createInMemoryFactStore, createInMemoryReviewQueue, createPipeline, type Pipeline } from "../../src/modules/extract/pipeline/index.ts";
import { createIdentityResolver, createInMemoryIdentityStore, type IdentityStore } from "../../src/modules/identity/index.ts";
import type { PersonDirectory } from "../../src/modules/drafts/index.ts";
import { chatConversationKey, contactFacts, createImportFollowThrough, type ConversationItem, type FollowThroughPort, type FollowThroughSummary, type InteractionRow, type PromiseDueRow } from "../../src/modules/imports/conversation.ts";
import { uuidGate } from "../../src/job-deps.ts";
import { createNextActionStep, type NextActionRow } from "../../src/modules/next-action/step.ts";
import type { NextActionFacts } from "../../src/modules/next-action/index.ts";
import { build } from "./consent-fakes.ts";

export const MEMBER = "44444444-4444-4444-8444-444444444444";

export function memoryImports() {
  const rows = new Map<string, ImportRow & { hash: string; errors: string[]; startedBy: string | null }>();
  const items = new Map<string, ConversationItem[]>();
  /** Imports whose pipeline was started (a paste with no question starts it in create, W2-G5). */
  const started: string[] = [];
  let n = 0;
  let m = 0;
  const toItems = (list: NewSourceItem[]): ConversationItem[] =>
    list.map((it) => {
      const uuid = `10000000-0000-4000-8000-${String(++m).padStart(12, "0")}`;
      return { id: uuid.replace(/-/g, ""), uuid, kind: it.kind, occurredAt: it.occurredAt, authorLabel: it.authorLabel, text: it.text };
    });
  const store: ImportWriteStore = {
    async create(_ws, i) {
      for (const r of rows.values()) if (r.source === i.source && r.hash === i.fileHash) return { id: r.id, created: false };
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      rows.set(id, { id, source: i.source, status: i.status, counts: i.counts, pendingText: i.pendingText, hash: i.fileHash, errors: i.errors, startedBy: i.startedBy });
      if (i.items && i.items.length > 0) {
        items.set(id, toItems(i.items));
        started.push(id);
      }
      return { id, created: true };
    },
    async get(_ws, id) {
      const r = rows.get(id);
      return r ? { id: r.id, source: r.source, status: r.status, counts: r.counts, pendingText: r.pendingText } : null;
    },
    async finish(_ws, id, r) {
      const row = rows.get(id);
      if (!row || row.status !== "needs_answer") return false;
      Object.assign(row, { status: r.status, counts: r.counts, errors: r.errors, pendingText: null });
      items.set(id, toItems(r.items));
      if (r.items.length > 0) started.push(id);
      return true;
    },
  };
  return { store, rows, items, started };
}

/** People read straight from the stored identity state: active, reachable on their first email or phone. */
export function stateDirectory(identityStore: IdentityStore, statuses = new Map<string, "active" | "withdrawn" | "erased">()): PersonDirectory {
  return {
    get: async (ws, id) => {
      const p = (await identityStore.load(ws)).people.find((x) => x.id === id);
      return p ? { id, status: statuses.get(id) ?? "active", email: p.emails[0] ?? null, phoneE164: p.phones[0] ?? null } : null;
    },
    setStatus: async (_ws, id, status) => void statuses.set(id, status),
  };
}

export async function buildHarness(opts: { at?: string; nextActionFacts?: (personId: string) => NextActionFacts | null } = {}) {
  const imports = memoryImports();
  const consent = build({ at: opts.at });
  const gateway = createGateway({
    text: new SimulatorText(),
    purposes: await loadAllPurposes("prompts"),
    budget: { reserve: async () => true, adjust: async () => {} },
    dailyTokenBudget: 1e12,
    record: async () => {},
    clockMs: () => performance.now(),
  });
  const facts = createInMemoryFactStore();
  const identityStore = createInMemoryIdentityStore();
  const statuses = new Map<string, "active" | "withdrawn" | "erased">();
  const people = stateDirectory(identityStore, statuses);
  const interactions = new Map<string, InteractionRow>();
  const dues = new Map<string, PromiseDueRow>();
  const summaries = new Map<string, FollowThroughSummary>();
  const port: FollowThroughPort = {
    load: async (_ws, importId) => {
      const row = imports.rows.get(importId);
      if (!row) return null;
      // As the Postgres port does: a group chat import (W3-G7) is marked by its counts.
      return { source: row.source, startedBy: row.startedBy, signingKeyId: "k1", items: structuredClone(imports.items.get(importId) ?? []), group: Object.hasOwn(row.counts, "group") };
    },
    promiseFacts: async (_ws, importId) => facts.all().filter((f) => f.importId === importId && f.kind === "promise").map((f) => ({ id: f.id, sourceId: f.sourceId, value: f.value, quote: f.quote })),
    saveInteractions: async (_ws, rows) => rows.forEach((r) => interactions.set(r.id, structuredClone(r))),
    savePromiseDues: async (_ws, rows) => rows.forEach((r) => dues.set(r.id, structuredClone(r))),
    saveSummary: async (_ws, importId, s) => void summaries.set(importId, structuredClone(s)),
  };
  const nextRows = new Map<string, NextActionRow>();
  const nextStep = createNextActionStep({
    store: {
      facts: async (_ws, id) => opts.nextActionFacts?.(id) ?? null,
      saveOpen: async (_ws, row) => void nextRows.set(row.personId, { ...row }),
    },
    system: consent.system,
  });
  const pipeline: Pipeline = createPipeline({
    gateway,
    sources: {
      load: async (_ws, importId) => ({
        purpose: isChatSource(imports.rows.get(importId)?.source ?? "") ? "chat_extract" : "email_extract",
        sources: (imports.items.get(importId) ?? []).map((i) => ({ id: i.id, text: i.text })),
      }),
    },
    facts,
    review: createInMemoryReviewQueue(),
    identity: createIdentityResolver({ store: identityStore }),
    identityStore,
    gate: uuidGate(consent.gate),
    people,
    sourceFacts: contactFacts,
    afterResolve: createImportFollowThrough({ port, people, consent: consent.store, recorder: () => consent.recorder }),
    // As the Postgres store does (chatConversationKeys): the windows of one chat import are one counterpart.
    conversations: async () =>
      new Map(
        [...imports.items.entries()].flatMap(([importId, list]) =>
          list.filter((i) => i.kind === "chat_window" && i.authorLabel).map((i) => [i.id, chatConversationKey(importId, i.authorLabel!)] as [string, string]),
        ),
      ),
    hooks: { nextAction: async (ready, ctx) => void (await nextStep(ready, ctx)) },
  });
  const run = async (importId: string, ctx: { workspaceId: string; clockOffsetDays: number }) => {
    await pipeline.extract(importId, ctx);
    await pipeline.resolve(ctx);
    return pipeline.finishImport(importId, ctx);
  };
  return { imports, consent, facts, identityStore, statuses, interactions, dues, summaries, nextRows, pipeline, run };
}
