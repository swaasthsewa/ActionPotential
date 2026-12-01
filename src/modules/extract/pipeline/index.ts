// Shared import pipeline (AC-R32.5, AC-R32.4, AC-R31.5, AC-R31.6). After any importer: extract, review queue,
// resolve identities, basis check. Each step is a Worker job that enqueues the next, idempotent per import.
// The next-action and draft steps attach later through `hooks` (tasks 21.5 and 23.1) and see only people who passed the basis check.
import { createHash } from "node:crypto";
import type { WorkspaceContext } from "../../../platform/clock/index.ts";
import { GatewayError, type Gateway, type SourceItem as GatewaySource } from "../../../platform/ai-gateway/index.ts";
import { enqueue, type Handler } from "../../../platform/jobs/index.ts";
import type { ConsentGate } from "../../consent/gate/index.ts";
import type { Channel } from "../../consent/types.ts";
import type { PersonDirectory } from "../../drafts/index.ts";
import type { IdentityResolver, IdentityState, IdentityStore, SourceItem as IdentitySource } from "../../identity/index.ts";

export type Confidence = "high" | "medium" | "low";

/** AC-R31.5: a Fact always keeps its Source_Item, its exact quote and a confidence. */
export interface StoredFact {
  id: string;
  workspaceId: string;
  importId: string;
  kind: string;
  value: string;
  quote: string;
  sourceId: string;
  confidence: Confidence;
}

export type ReviewReason = "low_confidence" | "flagged_source" | "extraction_refused";

export interface ReviewItem {
  id: string;
  workspaceId: string;
  importId: string;
  reason: ReviewReason;
  /** Plain words for the Review_Queue page. */
  detail: string;
  sourceId: string;
  factId: string | null;
}

export interface FactStore {
  /** Upsert by fact id, so a retried job adds nothing. */
  save(facts: StoredFact[]): Promise<void>;
  /** Facts that may feed identity resolution: every fact of the Workspace except low confidence ones, which wait in the Review_Queue. */
  accepted(workspaceId: string): Promise<StoredFact[]>;
}

export interface ReviewQueuePort {
  /** Upsert by item id. */
  add(items: ReviewItem[]): Promise<void>;
  list(workspaceId: string): Promise<ReviewItem[]>;
}

export interface ImportSources {
  /** The AI purpose that reads this import (chat_extract, email_extract, card_extract) and its Source_Items. */
  load(workspaceId: string, importId: string): Promise<{ purpose: string; sources: GatewaySource[] }>;
}

export interface ReadyPerson {
  personId: string;
  channel: Channel;
}

export interface BasisOutcome {
  ready: ReadyPerson[];
  blocked: { personId: string; reason: string }[];
}

export interface PipelineHooks {
  /** Task 21.5 attaches here. Receives only people who passed the basis check. */
  nextAction?(ready: ReadyPerson[], ctx: WorkspaceContext): Promise<void>;
  /** Task 23.1 attaches here, after nextAction. Receives only people who passed the basis check. */
  draft?(ready: ReadyPerson[], ctx: WorkspaceContext): Promise<void>;
}

/** Records which people a hook step already handled for an import, so a retried or repeated job does not run it twice. Postgres version attaches with the hooks. */
export interface HookLedger {
  has(workspaceId: string, importId: string, step: "nextAction" | "draft", personId: string): Promise<boolean>;
  add(workspaceId: string, importId: string, step: "nextAction" | "draft", personIds: string[]): Promise<void>;
}

export function createInMemoryHookLedger(): HookLedger {
  const done = new Set<string>();
  const k = (ws: string, imp: string, step: string, p: string) => [ws, imp, step, p].join("\u0000");
  return {
    async has(ws, imp, step, p) {
      return done.has(k(ws, imp, step, p));
    },
    async add(ws, imp, step, ps) {
      for (const p of ps) done.add(k(ws, imp, step, p));
    },
  };
}

export interface PipelineDeps {
  gateway: Pick<Gateway, "run">;
  sources: ImportSources;
  facts: FactStore;
  review: ReviewQueuePort;
  identity: IdentityResolver;
  identityStore: IdentityStore;
  gate: ConsentGate;
  people: PersonDirectory;
  hooks?: PipelineHooks;
  /** Defaults to an in-memory ledger. */
  hookLedger?: HookLedger;
  /** Called after the basis step of an import, so the import shows as finished (task 18.3). Idempotent. */
  onImportDone?(workspaceId: string, importId: string): Promise<void>;
}

export interface ExtractResult {
  stored: number;
  reviewed: number;
}

export interface Pipeline {
  /** Extracts Facts from each Source_Item on its own, so one withheld source does not lose the others. */
  extract(importId: string, ctx: WorkspaceContext): Promise<ExtractResult>;
  /** Resolves identities from every accepted Fact of the Workspace. */
  resolve(ctx: WorkspaceContext): Promise<IdentityState>;
  /**
   * AC-R36.8: asks the Consent_Gate for each resolved person and runs the hooks for those allowed only.
   * With an importId, only people with a Source_Item in that import are checked and each hook runs once per person and import.
   */
  basisCheck(state: IdentityState, ctx: WorkspaceContext, importId?: string): Promise<BasisOutcome>;
  /** Job handlers keyed by queue name for the Worker. Each enqueues the next step in the same transaction. */
  handlers(): Record<string, Handler>;
}

export const QUEUES = { extract: "pipeline_extract", resolve: "pipeline_resolve", basis: "pipeline_basis" } as const;

export const LOW_CONFIDENCE_DETAIL = "Low confidence: check this fact against the quote before it is used.";

interface ExtractedFact {
  kind: string;
  value: string;
  quote: string;
  sourceId: string;
  confidence: Confidence;
}

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

/** Model output is data, not truth: a fact must have text fields, point at the source that was sent, and quote that source exactly. */
function validFact(f: unknown, src: GatewaySource): f is ExtractedFact {
  if (!f || typeof f !== "object") return false;
  const x = f as Record<string, unknown>;
  return nonEmpty(x.kind) && nonEmpty(x.value) && nonEmpty(x.quote) && x.sourceId === src.id && src.text.includes(x.quote);
}

const idOf = (...parts: string[]): string => createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);

/** Importers hand over one job payload shape: the import id, plus the clock offset of the Workspace. */
export interface PipelinePayload {
  importId: string;
  clockOffsetDays?: number;
}

const ctxOf = (workspaceId: string, p: { clockOffsetDays?: unknown }): WorkspaceContext => ({
  workspaceId,
  clockOffsetDays: typeof p.clockOffsetDays === "number" ? p.clockOffsetDays : 0,
});

const IDENTITY_KINDS: Record<string, "name" | "organisation" | "email" | "phone"> = {
  person: "name",
  name: "name",
  organisation: "organisation",
  email: "email",
  phone: "phone",
};

export function createPipeline(deps: PipelineDeps): Pipeline {
  async function extract(importId: string, ctx: WorkspaceContext): Promise<ExtractResult> {
    const { purpose, sources } = await deps.sources.load(ctx.workspaceId, importId);
    const stored: StoredFact[] = [];
    const items: ReviewItem[] = [];
    for (const src of sources) {
      let output: { facts?: ExtractedFact[] };
      try {
        output = await deps.gateway.run<{ facts?: ExtractedFact[] }>(purpose, { sources: [src] }, ctx);
      } catch (e) {
        // Budget and provider failures are the job's to retry. Anything else is about this source's content.
        if (!(e instanceof GatewayError) || e.code === "budget" || e.code === "provider") throw e;
        const withheld = e.code === "injection_withheld";
        items.push({
          id: idOf(importId, src.id, e.code),
          workspaceId: ctx.workspaceId,
          importId,
          reason: withheld ? "flagged_source" : "extraction_refused",
          detail: withheld
            ? "This source looked like it contained instructions aimed at the assistant, so it was not read. Check it by hand."
            : `Nothing could be taken from this source safely (${e.code}). Check it by hand.`,
          sourceId: src.id,
          factId: null,
        });
        continue;
      }
      for (const raw of Array.isArray(output.facts) ? output.facts : []) {
        if (!validFact(raw, src)) {
          items.push({
            id: idOf(importId, src.id, "invalid_fact", JSON.stringify(raw) ?? ""),
            workspaceId: ctx.workspaceId,
            importId,
            reason: "extraction_refused",
            detail: "A fact from this source was dropped because it did not match the source text. Check the source by hand.",
            sourceId: src.id,
            factId: null,
          });
          continue;
        }
        // Fail closed: only the exact words high and medium count as trusted; anything else waits as low.
        const confidence: Confidence = raw.confidence === "high" || raw.confidence === "medium" ? raw.confidence : "low";
        const fact: StoredFact = {
          id: idOf(importId, src.id, raw.kind, raw.value, raw.quote),
          workspaceId: ctx.workspaceId,
          importId,
          kind: raw.kind,
          value: raw.value,
          quote: raw.quote,
          sourceId: src.id,
          confidence,
        };
        stored.push(fact);
        // AC-R31.6
        if (confidence === "low") {
          items.push({ id: idOf("review", fact.id), workspaceId: ctx.workspaceId, importId, reason: "low_confidence", detail: LOW_CONFIDENCE_DETAIL, sourceId: src.id, factId: fact.id });
        }
      }
    }
    await deps.facts.save(stored);
    await deps.review.add(items);
    return { stored: stored.length, reviewed: items.length };
  }

  async function resolve(ctx: WorkspaceContext): Promise<IdentityState> {
    const facts = await deps.facts.accepted(ctx.workspaceId);
    const bySource = new Map<string, IdentitySource>();
    for (const f of facts) {
      const item = bySource.get(f.sourceId) ?? { id: f.sourceId, facts: [] };
      const slot = IDENTITY_KINDS[f.kind];
      if (slot === "name") item.name ??= f.value;
      else if (slot) item[slot] ??= f.value;
      else item.facts!.push({ kind: f.kind, value: f.value });
      bySource.set(f.sourceId, item);
    }
    return deps.identity.resolve([...bySource.values()], ctx);
  }

  const ledger = deps.hookLedger ?? createInMemoryHookLedger();

  async function basisCheck(state: IdentityState, ctx: WorkspaceContext, importId?: string): Promise<BasisOutcome> {
    const out: BasisOutcome = { ready: [], blocked: [] };
    let people = state.people;
    if (importId !== undefined) {
      const inImport = new Set((await deps.sources.load(ctx.workspaceId, importId)).sources.map((s) => s.id));
      people = people.filter((p) => p.sourceItemIds.some((id) => inImport.has(id)));
    }
    for (const person of people) {
      const block = (reason: string) => out.blocked.push({ personId: person.id, reason });
      const contact = await deps.people.get(ctx.workspaceId, person.id);
      if (!contact) {
        block("no contact record");
        continue;
      }
      if (contact.status !== "active") {
        block(contact.status === "withdrawn" ? "withdrew consent" : "erased");
        continue;
      }
      const channel: Channel | null = contact.email ? "email" : contact.phoneE164 ? "whatsapp" : null;
      if (!channel) {
        block("no way to reach this person");
        continue;
      }
      const decision = await deps.gate.allow({ personId: person.id, purpose: "follow_up", channel }, ctx);
      if (decision.allowed) out.ready.push({ personId: person.id, channel });
      else block(decision.reason);
    }
    // Hooks run on the allowed people only, so a refused person can never reach a draft step.
    if (out.ready.length > 0) {
      for (const step of ["nextAction", "draft"] as const) {
        const hook = deps.hooks?.[step];
        if (!hook) continue;
        const todo: ReadyPerson[] = [];
        for (const r of out.ready) if (importId === undefined || !(await ledger.has(ctx.workspaceId, importId, step, r.personId))) todo.push(r);
        if (todo.length === 0) continue;
        await hook(todo, ctx);
        if (importId !== undefined) await ledger.add(ctx.workspaceId, importId, step, todo.map((r) => r.personId));
      }
    }
    return out;
  }

  function handlers(): Record<string, Handler> {
    const importIdOf = (p: Record<string, unknown>): string => {
      if (typeof p.importId !== "string" || p.importId.length === 0) throw new Error("pipeline job needs an importId");
      return p.importId;
    };
    const next = (tx: Parameters<Handler>[1], job: Parameters<Handler>[0], queue: string, importId: string) =>
      enqueue(tx, { workspaceId: job.workspaceId, queue, payload: { importId, clockOffsetDays: job.payload.clockOffsetDays ?? 0 } }, `${queue}:${importId}`);
    return {
      [QUEUES.extract]: async (job, tx) => {
        const importId = importIdOf(job.payload);
        await extract(importId, ctxOf(job.workspaceId, job.payload));
        await next(tx, job, QUEUES.resolve, importId);
      },
      [QUEUES.resolve]: async (job, tx) => {
        const importId = importIdOf(job.payload);
        await resolve(ctxOf(job.workspaceId, job.payload));
        await next(tx, job, QUEUES.basis, importId);
      },
      [QUEUES.basis]: async (job) => {
        const importId = importIdOf(job.payload);
        const ctx = ctxOf(job.workspaceId, job.payload);
        // The state is read again inside the job: resolve replaces the stored resolution, and a retry must see the stored one.
        await basisCheck(await deps.identityStore.load(ctx.workspaceId), ctx, importId);
        await deps.onImportDone?.(job.workspaceId, importId);
      },
    };
  }

  return { extract, resolve, basisCheck, handlers };
}

// ---------- in-memory ports for tests and the Simulator-backed local run ----------

export function createInMemoryFactStore(): FactStore & { all(): StoredFact[] } {
  const rows = new Map<string, StoredFact>();
  return {
    async save(facts) {
      for (const f of facts) rows.set(f.id, structuredClone(f));
    },
    async accepted(ws) {
      return [...rows.values()].filter((f) => f.workspaceId === ws && f.confidence !== "low").map((f) => structuredClone(f));
    },
    all: () => [...rows.values()].map((f) => structuredClone(f)),
  };
}

export function createInMemoryReviewQueue(): ReviewQueuePort {
  const rows = new Map<string, ReviewItem>();
  return {
    async add(items) {
      for (const i of items) rows.set(i.id, structuredClone(i));
    },
    async list(ws) {
      return [...rows.values()].filter((i) => i.workspaceId === ws).map((i) => structuredClone(i));
    },
  };
}
