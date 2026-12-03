// Shared import pipeline (AC-R32.5, AC-R32.4, AC-R31.5, AC-R31.6). After any importer: extract, review queue,
// resolve identities, basis check. Each step is a Worker job that enqueues the next, idempotent per import.
// The next-action and draft steps attach later through `hooks` (tasks 21.5 and 23.1) and see only people who passed the basis check.
// CR-02 W2-G5: a chat fact (a WhatsApp export or a pasted chat) stores the one line its quote came from (matchedLine).
import { createHash } from "node:crypto";
import type { WorkspaceContext } from "../../../platform/clock/index.ts";
import { GatewayError, runWithOrigin, type Gateway, type SourceItem as GatewaySource } from "../../../platform/ai-gateway/index.ts";
import { enqueue, staged, type Handler, type JobHandler, type JobScope } from "../../../platform/jobs/index.ts";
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
  /** True when a Simulator text port wrote the fact; false for a live model and for facts read by fixed rules (CR1-R14.1). */
  simulated: boolean;
  /**
   * The Gateway purpose and model that wrote the fact (facts.ai_purpose, ai_model; CR1-R35.3). Null or absent for a fact read by
   * a fixed rule, and a null model when the port did not report one.
   */
  aiPurpose?: string | null;
  aiModel?: string | null;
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
  /**
   * Facts that may feed identity resolution: every fact of the Workspace except low confidence ones, which wait in the
   * Review_Queue. The Postgres store also counts a low one once a reviewer confirms it, and drops a rejected one (task 17.4).
   */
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
  gateway: Pick<Gateway, "run" | "runTagged">;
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
  /**
   * Facts read by fixed rules from a source the Gateway read, such as the other side's address in a mail header (tasks 19.3,
   * 20.2). They pass the same checks as model output: the quote must be in the source.
   */
  sourceFacts?(src: GatewaySource): { kind: string; value: string; quote: string; confidence: Confidence }[];
  /**
   * Runs after identity resolution and before the basis check of an import: interactions, the import_existing_conversation
   * Basis and promise dates (src/modules/imports/conversation.ts). Idempotent per import.
   */
  afterResolve?(importId: string, state: IdentityState, ctx: WorkspaceContext): Promise<unknown>;
  /** Conversation key by Source_Item id, for items that are windows of one conversation with one counterpart (a chat). */
  conversations?(workspaceId: string): Promise<Map<string, string>>;
  /** People made outside identity resolution (booth visitors, seeded people), so an import joins them instead of copying them. */
  anchors?(workspaceId: string): Promise<IdentitySource[]>;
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
  /** The last job of an import: reads the stored resolution, runs afterResolve, the basis check with the hooks, then onImportDone. */
  finishImport(importId: string, ctx: WorkspaceContext): Promise<BasisOutcome>;
  /**
   * Job handlers keyed by queue name for the Worker. Each enqueues the next step. pipeline_extract is staged (CR-02 W3-L1): each
   * source's AI call runs with no transaction open and its answer is kept on the job row, so a retry calls the AI only for the
   * sources not read yet. pipeline_resolve takes the review-identity lock (W3-L2), as the Review page's merge decisions do.
   */
  handlers(): Record<string, JobHandler>;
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

/** Purposes whose sources are chat windows, one message line per stamp: their facts keep the matched line (CR2-R26.1). */
export const LINE_QUOTE_PURPOSES: ReadonlySet<string> = new Set(["chat_extract"]);
const MAX_OCCURRENCES = 50;

/**
 * The one source line a fact's quote stands for (CR2-R26.1, CR1-R50.9: "store and quote the matched line"). A model may quote
 * a few words of a line, or a run of lines up to a whole window; the Evidence is the full line, so it shows who said it and
 * when, and never the whole window. For a quote over several lines, the line that holds the fact's value (any case) is taken,
 * else the quote's first line with text. When the quote occurs more than once, the first occurrence whose lines hold the
 * value wins. The result is always a line of `text` (so it passes the same verbatim check), or `quote` unchanged when the
 * quote is not in the text. Pure.
 */
export function matchedLine(text: string, quote: string, value: string): string {
  if (quote === "" || !text.includes(quote)) return quote;
  const wanted = value.trim().toLowerCase();
  let fallback: string | null = null;
  for (let at = text.indexOf(quote), n = 0; at >= 0 && n < MAX_OCCURRENCES; at = text.indexOf(quote, at + 1), n++) {
    const start = text.lastIndexOf("\n", at) + 1;
    const endAt = text.indexOf("\n", at + quote.length);
    const lines = text.slice(start, endAt < 0 ? text.length : endAt).split("\n");
    const holding = wanted === "" ? undefined : lines.find((l) => l.toLowerCase().includes(wanted));
    if (holding !== undefined) return holding;
    fallback ??= lines.find((l) => l.trim() !== "") ?? lines[0] ?? quote;
  }
  return fallback ?? quote;
}

/** Importers hand over one job payload shape: the import id, plus the clock offset of the Workspace. */
export interface PipelinePayload {
  importId: string;
  clockOffsetDays?: number;
  /**
   * A later run of the same import's steps, such as after a member adds the other person's phone number (CR2-R14.2). The
   * next step's job key carries it, so the second run is not taken for the first one's job.
   */
  round?: string;
}

/** The job key of a pipeline step: one per import, and one per later round. */
export const pipelineJobKey = (queue: string, importId: string, round?: unknown): string =>
  typeof round === "string" && round.length > 0 ? `${queue}:${importId}:${round}` : `${queue}:${importId}`;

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

const normName = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();
/** Id of the identity item for a person named in a Source_Item: `<sourceId>~<normalised name>`. */
export const mentionItemId = (sourceId: string, name: string): string => `${sourceId}~${normName(name)}`;

/**
 * The identity items of one Source_Item (AC-R8.1, AC-R8.2). Pure; `facts` are in extraction order.
 *  - The author: who wrote the item (the first high-confidence person fact, such as a chat sender or a mail's From; else the
 *    first person fact). It takes the organisation, the other facts, and any email or phone not tied to a mention.
 *  - One mention per other person named in the item, marked `mention`. An email or phone quoted by the same line as the
 *    mention is that person's ("Priya Nair ka number ... hai"), so a colleague's number never joins the writer.
 *  - `conversation` (windows of one chat) gives the author that key and each mention the key plus its name, so the same
 *    counterpart, or the same named person, across windows is one person.
 */
export function identityItems(sourceId: string, facts: Pick<StoredFact, "kind" | "value" | "quote" | "confidence">[], conversation: string | null): IdentitySource[] {
  const people = facts.filter((f) => IDENTITY_KINDS[f.kind] === "name");
  const author = people.find((f) => f.confidence === "high") ?? people[0];
  const item: IdentitySource = { id: sourceId, facts: [] };
  if (author) item.name = author.value;
  if (conversation) item.conversation = conversation;
  const mentions = new Map<string, IdentitySource>();
  const quoteOwner = new Map<string, IdentitySource>();
  for (const f of people) {
    if (f === author || normName(f.value) === normName(author!.value)) continue;
    const id = mentionItemId(sourceId, f.value);
    let m = mentions.get(id);
    if (!m) {
      m = { id, name: f.value, mention: true, facts: [{ kind: "mentioned_in", value: f.quote }] };
      if (conversation) m.conversation = `${conversation}~${normName(f.value)}`;
      mentions.set(id, m);
    }
    if (!quoteOwner.has(f.quote)) quoteOwner.set(f.quote, m);
  }
  for (const f of facts) {
    const slot = IDENTITY_KINDS[f.kind];
    if (slot === "name") continue;
    if (slot === "email" || slot === "phone" || slot === "organisation") {
      // The line that names someone else describes that person: their number, address or organisation.
      const named = quoteOwner.get(f.quote);
      if (named) named[slot] ??= f.value;
      else item[slot] ??= f.value;
    } else item.facts!.push({ kind: f.kind, value: f.value });
  }
  return [item, ...mentions.values()];
}

/** One source's model answer as a job step keeps it (JSON): the checked output, or the Gateway's refusal code. */
type SourceRead =
  | { ok: true; output: { facts?: ExtractedFact[] }; simulated: boolean; purpose: string; model: string | null }
  | { ok: false; code: string };

/** Runs one AI call as a step: a staged job's JobScope.step, or a plain call outside a job. */
export type StepRunner = <T>(name: string, fn: () => Promise<T>) => Promise<T>;
const runNow: StepRunner = (_name, fn) => fn();

/** The review-identity lock (the key of src/views/review-actions-store.ts): identity resolution and reviewers' merges take turns. */
export const REVIEW_IDENTITY_LOCK_SQL = "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))";
export const reviewIdentityLockKey = (workspaceId: string): string => `review-identity:${workspaceId}`;

export function createPipeline(deps: PipelineDeps): Pipeline {
  async function extract(importId: string, ctx: WorkspaceContext, step: StepRunner = runNow): Promise<ExtractResult> {
    const { purpose, sources } = await deps.sources.load(ctx.workspaceId, importId);
    const lineQuotes = LINE_QUOTE_PURPOSES.has(purpose);
    const stored: StoredFact[] = [];
    const items: ReviewItem[] = [];
    for (const src of sources) {
      // In the Worker this is a job step: no transaction is open during the call, and a retry reuses the stored answer.
      const read = await step(`source:${src.id}`, async (): Promise<SourceRead> => {
        try {
          const tagged = await runWithOrigin<{ facts?: ExtractedFact[] }>(deps.gateway, purpose, { sources: [src] }, ctx);
          return { ok: true, output: tagged.output, simulated: tagged.simulated, purpose: tagged.purpose, model: tagged.model };
        } catch (e) {
          // Budget and provider failures are the job's to retry. Anything else is about this source's content.
          if (!(e instanceof GatewayError) || e.code === "budget" || e.code === "provider") throw e;
          return { ok: false, code: e.code };
        }
      });
      let output: { facts?: ExtractedFact[] };
      let simulated: boolean;
      let ran: { purpose: string; model: string | null };
      if (read.ok) {
        ({ output, simulated } = read);
        ran = { purpose: read.purpose, model: read.model };
      } else {
        const e = { code: read.code };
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
      const modelFacts: unknown[] = Array.isArray(output.facts) ? output.facts : [];
      const ruled: unknown[] = (deps.sourceFacts?.(src) ?? []).map((f) => ({ ...f, sourceId: src.id }));
      for (const [i, raw] of [...modelFacts, ...ruled].entries()) {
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
        // A chat fact keeps the line it came from, not a fragment or the whole window (CR2-R26.1); still a verbatim part of the source.
        const quote = lineQuotes ? matchedLine(src.text, raw.quote, raw.value) : raw.quote;
        const fact: StoredFact = {
          id: idOf(importId, src.id, raw.kind, raw.value, quote),
          workspaceId: ctx.workspaceId,
          importId,
          kind: raw.kind,
          value: raw.value,
          quote,
          sourceId: src.id,
          confidence,
          // Facts read by fixed rules come after the model's and are never Simulator output.
          simulated: simulated && i < modelFacts.length,
          // Provenance follows the same split: only the model's own facts name the purpose and model (CR1-R35.3).
          aiPurpose: i < modelFacts.length ? ran.purpose : null,
          aiModel: i < modelFacts.length ? ran.model : null,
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
    const conversations = (await deps.conversations?.(ctx.workspaceId)) ?? new Map<string, string>();
    const bySource = new Map<string, StoredFact[]>();
    for (const f of facts) bySource.set(f.sourceId, [...(bySource.get(f.sourceId) ?? []), f]);
    const items: IdentitySource[] = [];
    for (const [sourceId, list] of bySource) items.push(...identityItems(sourceId, list, conversations.get(sourceId) ?? null));
    const anchors = (await deps.anchors?.(ctx.workspaceId)) ?? [];
    return deps.identity.resolve([...items, ...anchors], ctx);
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

  function handlers(): Record<string, JobHandler> {
    const importIdOf = (p: Record<string, unknown>): string => {
      if (typeof p.importId !== "string" || p.importId.length === 0) throw new Error("pipeline job needs an importId");
      return p.importId;
    };
    const next = (tx: Parameters<Handler>[1], job: Parameters<Handler>[0], queue: string, importId: string) => {
      const round = typeof job.payload.round === "string" ? job.payload.round : undefined;
      const payload: Record<string, unknown> = { importId, clockOffsetDays: job.payload.clockOffsetDays ?? 0 };
      if (round) payload.round = round;
      return enqueue(tx, { workspaceId: job.workspaceId, queue, payload }, pipelineJobKey(queue, importId, round));
    };
    return {
      // Staged: the sources and the facts are read and written by the stores in short transactions of their own, each AI call
      // is a step with no transaction open, and the next step is enqueued once (its job key).
      [QUEUES.extract]: staged(async (job, scope: JobScope) => {
        const importId = importIdOf(job.payload);
        await extract(importId, ctxOf(job.workspaceId, job.payload), (name, fn) => scope.step(name, fn));
        await scope.tx((tx) => next(tx, job, QUEUES.resolve, importId));
      }),
      [QUEUES.resolve]: async (job, tx) => {
        const importId = importIdOf(job.payload);
        // The review-identity lock first, held to the end of this job's transaction: a reviewer's merge or undo cannot change
        // the stored resolution between its load and its save (CR1-R50.7, CR-D07).
        await tx.query(REVIEW_IDENTITY_LOCK_SQL, [reviewIdentityLockKey(job.workspaceId)]);
        await resolve(ctxOf(job.workspaceId, job.payload));
        await next(tx, job, QUEUES.basis, importId);
      },
      [QUEUES.basis]: async (job) => {
        await finishImport(importIdOf(job.payload), ctxOf(job.workspaceId, job.payload));
      },
    };
  }

  async function finishImport(importId: string, ctx: WorkspaceContext): Promise<BasisOutcome> {
    // The state is read again inside the job: resolve replaces the stored resolution, and a retry must see the stored one.
    const state = await deps.identityStore.load(ctx.workspaceId);
    await deps.afterResolve?.(importId, state, ctx);
    const out = await basisCheck(state, ctx, importId);
    await deps.onImportDone?.(ctx.workspaceId, importId);
    return out;
  }

  return { extract, resolve, basisCheck, finishImport, handlers };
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
