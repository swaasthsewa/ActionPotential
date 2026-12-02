// The Kiro Lab privacy check (CR-01 task 42.2; CR1-R45.2, CR1-R45.3, AC-R19.5, AC-R12.4a, AC-R22). Route view of
// POST /api/lab/mcp-run, pure over its ports so it is unit tested without Postgres.
//
// It runs the demo prompt the way the Kiro power's event-follow-up skill starts: `today`, then `search_people` for the main
// word of "yesterday's expo", then `search_people` for the organisation of the seed's withdrawn person, so the answer shows
// what the power receives for someone who withdrew. Every call goes through McpServer.call with the sandbox's MCP key, so the
// key check and the tool code are the ones the stdio server runs (mcp/server.ts). The answer is the JSON of those calls, the
// AI tokens the run used (from the sandbox's AI usage log, ai_usage_calls) and the Injection_Check of each result.
//
// Before the answer leaves, it is checked: a withdrawn or erased hit must be exactly { "status": ... }, and no name, email or
// phone of a withdrawn seed person may appear anywhere in it. A failed check withholds the whole answer.
import { buildSeed } from "../../seed/index.ts";
import type { McpServer, ToolName } from "../../mcp/server.ts";
import { scoreInjection, injectionCheck } from "../platform/injection-check/index.ts";

export const LAB_PROMPT = "Using ActionPotential, tell me who from yesterday's expo I should follow up with first.";

/** Requests a minute per address for POST /api/lab/mcp-run (CR1-R56.9); the edge guard's OPEN_LIMITED_ROUTES holds the same. */
export const LAB_MCP_RUN_PER_MINUTE = 30;

export const LAB_RUN_PATH = "/api/lab/mcp-run";

/** The organisation of the seed's withdrawn person (Ananya Rao, case withdrawn_quoted): the query matches her by organisation. */
export const WITHDRAWN_QUERY = "Lotus Public Trust";

export interface LabCall {
  tool: ToolName;
  args: Record<string, unknown>;
  /** Why the power makes this call, in plain words. */
  why: string;
}

export const LAB_CALLS: readonly LabCall[] = [
  { tool: "today", args: {}, why: "What needs the owner today: reviews, follow-ups due, revival candidates and drafts waiting." },
  { tool: "search_people", args: { query: "expo" }, why: "The people met at an expo. The event-follow-up skill searches the main word of the event." },
  { tool: "search_people", args: { query: WITHDRAWN_QUERY }, why: "An organisation whose contact withdrew consent, to show what the power receives for a withdrawn person." },
];

export const WITHDRAWN_NOTE = "The withdrawn person appears only as { status: withdrawn }: no name, phone or email reaches the power.";
export const NO_TOKENS_NOTE =
  "0 tokens: today and search_people read the stored data and call no AI model. The sandbox runs on the Simulators, which use no paid tokens.";
export const TOKENS_NOTE = "The AI tokens the sandbox used during this run, from its AI usage log.";

export const LAB_ERRORS = {
  cross_site: "Requests from another site are refused.",
  unavailable: "The privacy check could not run right now. Nothing was changed. Try again in a moment.",
  withheld: "The answer was withheld because it held details of a withdrawn person. Nothing was shown.",
} as const;

export interface LabCallResult extends LabCall {
  /** The tool's data, or the server's refusal with its reason. */
  result: Record<string, unknown>;
}

export interface InjectionFinding {
  /** 1-based position in `calls`. */
  call: number;
  tool: ToolName;
  score: number;
  hits: string[];
  decision: "pass" | "withhold";
}

export interface LabRunBody {
  ok: true;
  prompt: string;
  calls: LabCallResult[];
  tokens: { input: number; output: number; note: string };
  injectionFindings: InjectionFinding[];
  note: string;
}

export type LabRunAnswer = { status: 200; body: LabRunBody } | { status: 403 | 500 | 503; body: { ok: false; reason: string } };

/** One opened sandbox: the MCP_Server bound to its key store, the key to present, and its AI token totals. */
export interface LabRun {
  server: McpServer;
  key: string;
  tokens(): Promise<{ input: number; output: number }>;
}

export interface LabRunDeps {
  /** Makes or reuses the sandbox and builds the server for it (src/views/lab-sandbox-store.ts in the route). */
  open(): Promise<LabRun>;
}

/** Name, email and phone of each withdrawn person in the seed: none of them may reach the answer. */
export interface WithheldPerson {
  name: string;
  email: string | null;
  phone: string | null;
}

/** The seed's withdrawn people. Their details do not depend on the Clock reading, so any instant builds the same list. */
export function withdrawnSeedPeople(): WithheldPerson[] {
  return buildSeed(new Date(0))
    .cases.filter((c) => c.withdrawn === true)
    .map((c) => ({ name: c.person.name, email: c.person.email, phone: c.person.phone }));
}

const digits = (s: string): string => s.replace(/\D/g, "");

/**
 * Every way a withdrawn person's details could be written in the answer: the full name and each name part as whole words,
 * the email, and the phone as given and as digits.
 */
function forbidden(people: readonly WithheldPerson[]): { words: string[]; texts: string[]; digitRuns: string[] } {
  const words = new Set<string>();
  const texts = new Set<string>();
  const digitRuns = new Set<string>();
  for (const p of people) {
    words.add(p.name.toLowerCase());
    for (const part of p.name.split(/\s+/)) if (part.length >= 3) words.add(part.toLowerCase());
    if (p.email) texts.add(p.email.toLowerCase());
    if (p.phone) {
      texts.add(p.phone.toLowerCase());
      if (digits(p.phone).length >= 8) digitRuns.add(digits(p.phone));
    }
  }
  return { words: [...words], texts: [...texts], digitRuns: [...digitRuns] };
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Null when the answer is safe to show; otherwise what is wrong, without the detail itself. Checks every search hit that is
 * not active (it must hold `status` and nothing else) and the whole text for any withdrawn person's details. The text checked
 * is the answer with the prompt and the calls' arguments taken out, since those are written by the App, not returned by the
 * server.
 */
export function redactionProblem(calls: readonly LabCallResult[], people: readonly WithheldPerson[]): string | null {
  for (const [i, c] of calls.entries()) {
    if (c.tool !== "search_people") continue;
    const hits = c.result.hits;
    if (!Array.isArray(hits)) continue;
    for (const h of hits) {
      if (!isRecord(h)) return `call ${i + 1}: a hit is not an object`;
      if (h.status === "active") continue;
      const keys = Object.keys(h);
      if (keys.length !== 1 || keys[0] !== "status") return `call ${i + 1}: a ${String(h.status)} hit carries more than its status`;
    }
  }
  const returned = JSON.stringify(calls.map((c) => c.result)).toLowerCase();
  const f = forbidden(people);
  const found =
    f.words.some((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(w)}($|[^\\p{L}\\p{N}])`, "u").test(returned)) ||
    f.texts.some((t) => returned.includes(t)) ||
    // A phone written with spaces, dashes or a plus, as one run: digits from unrelated values are never joined.
    [...returned.matchAll(/\+?\d[\d\s().-]{6,}\d/g)].some((m) => f.digitRuns.some((d) => digits(m[0]).includes(d)));
  return found ? "a withdrawn person's details appear in the answer" : null;
}

/** The Injection_Check of each result, as the power would see it: the result's JSON text. */
export function injectionFindings(calls: readonly LabCallResult[]): InjectionFinding[] {
  return calls.map((c, i) => {
    const text = JSON.stringify(c.result);
    const r = scoreInjection(text);
    return { call: i + 1, tool: c.tool, score: r.score, hits: r.hits, decision: injectionCheck(text) };
  });
}

/** Runs the calls in order and builds the answer. Throws when a port fails; the action below turns that into a refusal. */
export async function runLabPrompt(deps: LabRunDeps): Promise<LabRunBody> {
  const run = await deps.open();
  const before = await run.tokens();
  const calls: LabCallResult[] = [];
  for (const c of LAB_CALLS) {
    const r = await run.server.call(run.key, c.tool, c.args);
    calls.push({ ...c, args: { ...c.args }, result: r.ok ? r.data : { refused: r.kind, message: r.message } });
  }
  const after = await run.tokens();
  const input = Math.max(0, after.input - before.input);
  const output = Math.max(0, after.output - before.output);
  return {
    ok: true,
    prompt: LAB_PROMPT,
    calls,
    tokens: { input, output, note: input + output === 0 ? NO_TOKENS_NOTE : TOKENS_NOTE },
    injectionFindings: injectionFindings(calls),
    note: WITHDRAWN_NOTE,
  };
}

/**
 * POST /api/lab/mcp-run after the same-site check. 200 with the answer; 500 when the redaction check fails (nothing of the
 * answer is sent); 503 when the sandbox or a tool could not run. `onFailure` logs the cause, never the answer.
 */
export async function labRunAction(deps: LabRunDeps, onFailure: (where: string, e: unknown) => void, people: readonly WithheldPerson[] = withdrawnSeedPeople()): Promise<LabRunAnswer> {
  let body: LabRunBody;
  try {
    body = await runLabPrompt(deps);
  } catch (e) {
    onFailure("/api/lab/mcp-run", e);
    return { status: 503, body: { ok: false, reason: LAB_ERRORS.unavailable } };
  }
  const problem = redactionProblem(body.calls, people);
  if (problem) {
    onFailure("/api/lab/mcp-run redaction check", new Error(problem));
    return { status: 500, body: { ok: false, reason: LAB_ERRORS.withheld } };
  }
  return { status: 200, body };
}
