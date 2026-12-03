// MCP_Server (AC-R19.1 to AC-R19.9). Transport-free: `call` takes an MCP_Key, a tool name and arguments, and returns a result.
// Every tool calls the same module action the UI calls, through ports bound to one Workspace's RLS transaction by `deps.scope`
// (AC-R19.4). The server holds read and draft rights only: it has no port that approves, hands over, sends, withdraws or deletes.
// The per-key limiter (CR-01 task 63.2; CR1-R56.3, CR1-R56.5, CR1-R56.7): with `deps.callLimit`, each call of a known tool by a
// recognised key counts against the plan's mcp_calls_minute in this process. The plan is read in the call's own transaction
// (scope.limits), so a call stays one transaction (AC-R19.4). A hard limit refuses the call (kind "rate_limited") with the
// reason, when it resets and what to do, before the tool runs; a soft one lets it through. A workspace with no plan, or a plan
// without the key, is not limited. The Kiro Lab run has no callLimit: its route is limited per address by the edge guard
// (30 a minute, CR1-R56.9).
import { hashToken } from "../src/platform/security/tokens.ts";
import { limitFor, refusalText, type PlanLimits } from "../src/platform/limits/index.ts";
import type { MinuteLimiter } from "../src/platform/limits/minute-limiter.ts";
import { checkMcpKey, type McpKeyStore } from "../src/modules/mcp-key/index.ts";
import { todaySummary, type TodayStore } from "../src/modules/today/index.ts";
import type { PersonHit } from "../src/modules/people/search.ts";
import { PURPOSES, CHANNELS, type DraftService, type PersonDirectory } from "../src/modules/drafts/index.ts";
import type { ConsentStore } from "../src/modules/consent/ledger/index.ts";
import type { LedgerVerifier } from "../src/modules/consent/verifier/index.ts";
import type { Basis, Channel, ConsentPurpose, Method } from "../src/modules/consent/types.ts";
import { now, type WorkspaceContext } from "../src/platform/clock/index.ts";

export const TOOL_NAMES = ["today", "search_people", "people_without_basis", "get_timeline", "import_status", "explain_consent", "revival_candidates", "draft_follow_up", "verify_ledger"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export const SIMULATED_LABEL = "Simulated";
export const APP_CLICK_REFUSAL = "The action is a click in the App. This server can read and draft, and it never approves, hands over, sends, withdraws on someone's behalf or deletes.";
export const NO_KEY_MESSAGE = "No MCP key was given. The workspace owner creates one on the Admin page, Integrations tab; pass it with the call.";
export const BAD_KEY_MESSAGE = "This MCP key is not recognised. It may be wrong, or a newer key may have replaced it. The workspace owner can create a new key on the Admin page, Integrations tab.";
/** The refusal for a key the owner revoked (original task 34, AC-R19.3). */
export const REVOKED_KEY_MESSAGE = "This MCP key was revoked by the workspace owner. Ask them for a new key.";

/**
 * People search for the MCP_Server (CR2-R39.1, CR-M01): the store matches in SQL over the people the web lists
 * (LISTED_PERSON_SQL: no merged-away or mention-only person), so no candidate cap applies before matching. A withdrawn or erased
 * person is found but comes back as the status alone (AC-R9.5, AC-R19.5).
 */
export interface PeopleFinder {
  search(workspaceId: string, query: string): Promise<PersonHit[]>;
}

/** Why a listed person has no basis: no consent record at all, or records of which none is in force (withdrawn, erased, or a minor's without a guardian). */
export type NoBasisReason = "no_record" | "none_in_force";
export interface NoBasisPerson {
  personId: string;
  name: string;
  organisation: string | null;
  /** Names of the Events the person was met at, newest first. */
  events: string[];
  reason: NoBasisReason;
}
/** Active, listed people with no consent in force for any purpose (CR2-R39.1, CR-M02). Read only. */
export interface NoBasisStore {
  /** At most `limit` people, newest first, and how many there are in all. */
  list(workspaceId: string, limit: number): Promise<{ total: number; people: NoBasisPerson[] }>;
}

export interface RecentEvent {
  eventId: string;
  name: string;
  /** ISO dates (YYYY-MM-DD) as entered on the Event, or null when not set. */
  startsOn: string | null;
  endsOn: string | null;
}
/** The Events of the last RECENT_EVENT_DAYS days and the coming ones, for `today` (CR2-R39.1, CR-M02). */
export interface RecentEventsStore {
  /** `today` is the workspace's own date (the Clock with its demo offset), YYYY-MM-DD. */
  recent(workspaceId: string, today: string, days: number, limit: number): Promise<RecentEvent[]>;
}

export interface TimelineEntry {
  at: string;
  source: string;
  summary: string;
  /** The quote or source id that supports the entry (AC-R5.x Evidence). */
  evidence: string | null;
}
export interface TimelineStore {
  entries(workspaceId: string, personId: string): Promise<TimelineEntry[]>;
}
export interface ImportStatus {
  importId: string;
  source: string;
  state: string;
  processed: number;
  total: number;
  findings: string[];
  /** True when a Simulator produced the findings. */
  simulated?: boolean;
}
export interface ImportStatusStore {
  /** One import by id, or the newest one when `importId` is null. */
  status(workspaceId: string, importId: string | null): Promise<ImportStatus | null>;
}
export interface RevivalCandidate {
  personId: string;
  name: string;
  score: number;
  /** Plain-language stall reason. */
  reason: string;
  evidence: string | null;
  simulated?: boolean;
}
export interface RevivalCandidateSource {
  candidates(ctx: WorkspaceContext): Promise<RevivalCandidate[]>;
}

/** Ports for one Workspace, valid inside one `scope` call. */
export interface McpScope {
  ctx: WorkspaceContext;
  /** The workspace's plan limits, read in this call's transaction (for the per-key limiter); absent in test scopes. */
  limits?(): Promise<PlanLimits | null>;
  sandbox: boolean;
  today: TodayStore;
  events: RecentEventsStore;
  people: PeopleFinder;
  noBasis: NoBasisStore;
  directory: PersonDirectory;
  timeline: TimelineStore;
  imports: ImportStatusStore;
  consent: ConsentStore;
  revival: RevivalCandidateSource;
  drafts: DraftService;
  verifier: LedgerVerifier;
}

/** The plan's per-key call limit: the per-process limiter and the Clock. The plan comes from scope.limits. */
export interface McpCallLimit {
  limiter: MinuteLimiter;
  now(): Date;
}

export interface McpDeps {
  keys: McpKeyStore;
  scope<T>(workspaceId: string, fn: (scope: McpScope) => Promise<T>): Promise<T>;
  callLimit?: McpCallLimit;
}

export type McpResult =
  | { ok: true; tool: ToolName; data: Record<string, unknown> }
  | { ok: false; kind: "auth" | "refused" | "bad_request" | "unknown_tool" | "rate_limited"; message: string };

export interface McpServer {
  call(key: string | null | undefined, tool: string, args?: unknown): Promise<McpResult>;
}

export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  today: "What needs you: reviews waiting, follow-ups due, revival candidates, drafts waiting, and the recent and coming Events with their dates.",
  search_people: "Find people by name, organisation, event or tag. A withdrawn person shows only the status withdrawn.",
  people_without_basis: "List the people with no consent in force for any purpose, so no message can be drafted for them. Reads only; consent is recorded in the App.",
  get_timeline: "One person's timeline across sources, with evidence.",
  import_status: "Progress and findings of an import. Without an id, the newest import.",
  explain_consent: "The basis, receipts and history of consent for a person, in plain words. Changes nothing.",
  revival_candidates: "Ranked stalled deals with the reason each stalled.",
  draft_follow_up: "Create a draft for your approval. It goes through the consent check and is never sent.",
  verify_ledger: "Verify the workspace's consent chain and report the first break, if any.",
};

const WRITE_VERB = /(approv|hand[\s_-]?over|send|withdraw|delete|erase|remov|purge|destroy)/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEXT = 4000;
const MAX_CANDIDATES = 20;
/** `today` lists the Events that ended in the last 30 days or have not ended yet, at most 10 (CR-M02). */
export const RECENT_EVENT_DAYS = 30;
export const RECENT_EVENT_LIMIT = 10;
/** `people_without_basis` lists at most this many people and gives the total. */
export const NO_BASIS_LIMIT = 100;

const bad = (message: string): McpResult => ({ ok: false, kind: "bad_request", message });
const argsOf = (a: unknown): Record<string, unknown> => (a && typeof a === "object" && !Array.isArray(a) ? (a as Record<string, unknown>) : {});
const str = (v: unknown, max = MAX_TEXT): string | null => (typeof v === "string" && v.trim() !== "" && v.length <= max ? v : null);

const BASIS_WORDS: Record<Basis, string> = { consent: "they gave consent", voluntary_provision: "they handed over their details voluntarily" };
const METHOD_WORDS: Record<Method, string> = {
  self_qr: "on their own phone through the QR code",
  card_given: "by giving a card",
  staff_verbal: "by telling staff in person",
  import_existing_conversation: "through an existing conversation that was imported",
  guardian_link: "through a parent or guardian who confirmed on their own link",
};
const PURPOSE_WORDS: Record<ConsentPurpose, string> = {
  follow_up: "follow-up messages",
  marketing_email: "marketing email",
  marketing_whatsapp: "marketing WhatsApp messages",
  event_updates: "event updates",
  admissions_updates: "admissions updates",
};

/** "3 people have no consent in force, so no message can be drafted for them. ..." (copy-voice: what happened, what it means, what to do). */
export function noBasisSentence(total: number, shown: number): string {
  if (total === 0) return "Every listed person has consent in force for at least one purpose.";
  const who = total === 1 ? "1 person has" : `${total} people have`;
  const more = shown < total ? ` The ${shown} newest are listed.` : "";
  return `${who} no consent in force, so no message can be drafted for them. Record their consent in the App first.${more}`;
}

/** Marks a value with the Simulated label when Sandbox_Mode is on and a Simulator produced it (AC-R19.9). */
const labelled = <T extends object>(sandbox: boolean, simulated: boolean | undefined, v: T): T & { label?: string } => (sandbox && simulated ? { ...v, label: SIMULATED_LABEL } : v);

export function createMcpServer(deps: McpDeps): McpServer {
  async function run(scope: McpScope, tool: ToolName, a: Record<string, unknown>): Promise<McpResult> {
    const ok = (data: Record<string, unknown>): McpResult => ({ ok: true, tool, data });
    const { ctx } = scope;
    switch (tool) {
      case "today": {
        const summary = await todaySummary(scope.today, ctx);
        const recentEvents = await scope.events.recent(ctx.workspaceId, now(ctx).toISOString().slice(0, 10), RECENT_EVENT_DAYS, RECENT_EVENT_LIMIT);
        return ok({ ...summary, recentEvents });
      }
      case "search_people": {
        const q = str(a.query, 200);
        if (!q) return bad("search_people needs a non-empty text `query` of at most 200 characters.");
        return ok({ hits: await scope.people.search(ctx.workspaceId, q) });
      }
      case "people_without_basis": {
        const r = await scope.noBasis.list(ctx.workspaceId, NO_BASIS_LIMIT);
        return ok({ total: r.total, shown: r.people.length, sentence: noBasisSentence(r.total, r.people.length), people: r.people });
      }
      case "get_timeline": {
        const id = str(a.personId, 64);
        if (!id || !UUID.test(id)) return bad("get_timeline needs a `personId` that is a UUID.");
        const person = await scope.directory.get(ctx.workspaceId, id);
        if (!person) return bad("No person with that id in this workspace.");
        if (person.status !== "active") return ok({ status: person.status });
        return ok({ status: "active", entries: await scope.timeline.entries(ctx.workspaceId, id) });
      }
      case "import_status": {
        const id = a.importId === undefined || a.importId === null ? null : str(a.importId, 64);
        if (a.importId !== undefined && a.importId !== null && !id) return bad("`importId` must be a short text when given.");
        const s = await scope.imports.status(ctx.workspaceId, id);
        if (!s) return bad("No import found.");
        return ok({ import: labelled(scope.sandbox, s.simulated, { ...s }) });
      }
      case "explain_consent": {
        const id = str(a.personId, 64);
        if (!id || !UUID.test(id)) return bad("explain_consent needs a `personId` that is a UUID.");
        const person = await scope.directory.get(ctx.workspaceId, id);
        if (!person) return bad("No person with that id in this workspace.");
        if (person.status === "erased") return ok({ status: "erased", explanation: "This person's details were erased. Only the fact of the erasure is kept." });
        const receipts = await scope.consent.receiptsForPerson(ctx.workspaceId, id);
        const events = await scope.consent.eventsForReceipts(ctx.workspaceId, receipts.map((r) => r.id));
        const lines = receipts.map((r) => {
          const evs = events.filter((e) => e.receiptId === r.id).sort((x, y) => x.seq - y.seq);
          const last = evs[evs.length - 1];
          const state = last?.kind === "withdrawn" ? `withdrawn on ${last.at}` : "still in force";
          return `For ${PURPOSE_WORDS[r.purpose]} by ${r.channel}: ${BASIS_WORDS[r.basis]} ${METHOD_WORDS[r.method]} on ${r.capturedAt}; ${state}.`;
        });
        const explanation = receipts.length === 0 ? "There is no consent record for this person, so no message can be drafted for them." : lines.join(" ");
        return ok({
          status: person.status,
          explanation,
          receipts: receipts.map((r) => ({ id: r.id, purpose: r.purpose, channel: r.channel, basis: r.basis, method: r.method, capturedAt: r.capturedAt })),
          history: events.map((e) => ({ receiptId: e.receiptId, seq: e.seq, kind: e.kind, at: e.at })),
        });
      }
      case "revival_candidates": {
        const all = await scope.revival.candidates(ctx);
        const ranked = [...all].sort((x, y) => y.score - x.score).slice(0, MAX_CANDIDATES);
        return ok({ candidates: ranked.map((c) => labelled(scope.sandbox, c.simulated, { personId: c.personId, name: c.name, score: c.score, reason: c.reason, evidence: c.evidence })) });
      }
      case "draft_follow_up": {
        const personId = str(a.personId, 64);
        if (!personId || !UUID.test(personId)) return bad("draft_follow_up needs a `personId` that is a UUID.");
        const channel = a.channel as Channel;
        if (!CHANNELS.includes(channel)) return bad("`channel` must be email or whatsapp.");
        const purpose = (a.purpose === undefined ? "follow_up" : a.purpose) as ConsentPurpose;
        if (!PURPOSES.includes(purpose)) return bad("`purpose` is not a known consent purpose.");
        const body = str(a.body);
        if (!body) return bad("draft_follow_up needs the message `body`.");
        const subject = a.subject === undefined ? undefined : (str(a.subject, 200) ?? undefined);
        if (a.subject !== undefined && subject === undefined) return bad("`subject` must be a short text when given.");
        // The DraftService asks the Consent_Gate and returns status waiting or blocked with the reason (AC-R19.7).
        const d = await scope.drafts.create({ personId, channel, purpose, body, ...(subject === undefined ? {} : { subject }) }, ctx);
        return ok({ draft: { id: d.id, personId: d.personId, channel: d.channel, purpose: d.purpose, status: d.status, blockedReason: d.blockedReason, subject: d.subject, body: d.body } });
      }
      case "verify_ledger": {
        const r = await scope.verifier.verifyStored(ctx);
        return ok(r.ok ? { ok: true, message: "The consent chain is intact." } : { ok: false, firstBreakSeq: r.firstBreakSeq, message: r.reason });
      }
    }
  }

  return {
    async call(key, tool, args) {
      if (typeof key !== "string" || key === "") return { ok: false, kind: "auth", message: NO_KEY_MESSAGE };
      const who = await checkMcpKey(deps.keys, key);
      if (!who.ok) return { ok: false, kind: "auth", message: who.reason === "revoked" ? REVOKED_KEY_MESSAGE : BAD_KEY_MESSAGE };
      if (!(TOOL_NAMES as readonly string[]).includes(tool)) {
        if (WRITE_VERB.test(tool)) return { ok: false, kind: "refused", message: APP_CLICK_REFUSAL };
        return { ok: false, kind: "unknown_tool", message: `Unknown tool. The tools are: ${TOOL_NAMES.join(", ")}.` };
      }
      const callLimit = deps.callLimit;
      return deps.scope(who.workspaceId, async (scope): Promise<McpResult> => {
        if (callLimit && scope.limits) {
          // Keyed by the key's hash, so the limiter never holds a key itself.
          const hit = callLimit.limiter.hit(`mcp:${hashToken(key).toString("hex")}`, limitFor(await scope.limits(), "mcp_calls_minute"));
          if (hit.outcome === "refuse" && hit.limit !== null) {
            const r = refusalText({ key: "mcp_calls_minute", limit: hit.limit, used: hit.limit, adding: 1, now: callLimit.now() });
            return { ok: false, kind: "rate_limited", message: r.text };
          }
        }
        return run(scope, tool as ToolName, argsOf(args));
      });
    },
  };
}
