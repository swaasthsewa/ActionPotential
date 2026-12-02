// AI_Gateway (AC-R28.3, AC-R28.5, AC-R28.8, AC-R31.1, AC-R31.3a, AC-R31.3b, AC-R31.4).
// Every model call goes through run(). Dependency-free: Schema is structural (Zod-compatible).
import type { WorkspaceContext } from "../clock/index.ts";
import { injectionCheck } from "../injection-check/index.ts";
import type { AiTextPort } from "../ports/index.ts";

export interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: unknown };
}

export interface SourceItem {
  id: string;
  text: string;
}

export interface Fact {
  quote: string;
  sourceId: string;
  [k: string]: unknown;
}

export interface PurposeInput {
  sources: SourceItem[];
}

export interface Purpose<O = unknown> {
  name: string;
  /** Trusted instructions, never mixed with outside text. */
  systemPrompt: string;
  schema: Schema<O>;
  /** Per-purpose input token budget (AC-R28.5), from the purpose's budget.json. */
  maxInputTokens?: number;
  /** Output tokens reserved with the input, so concurrent calls cannot pass the daily cap by their output. */
  maxOutputTokens?: number;
  /** Defaults to output.facts when that is an array. */
  facts?(output: O): Fact[];
  /** Returns a reason when the output breaks the purpose's rule, otherwise null. */
  guard?(output: O, input: PurposeInput): string | null;
}

export type RejectionCode = "budget" | "injection_withheld" | "provider" | "schema" | "evidence" | "secret_leak" | "prompt_leak" | "guard";

export class GatewayError extends Error {
  readonly code: RejectionCode;
  constructor(code: RejectionCode, detail: string) {
    super(`ai gateway refused (${code}): ${detail}`);
    this.name = "GatewayError";
    this.code = code;
  }
}

export interface BudgetStore {
  /** Atomically adds `tokens` to today's use when the total stays within `cap`. Returns false (and adds nothing) otherwise. */
  reserve(ctx: WorkspaceContext, tokens: number, cap: number): Promise<boolean>;
  /** Corrects today's use by a signed delta, for example actual minus reserved tokens, or a refund. */
  adjust(ctx: WorkspaceContext, delta: number): Promise<void>;
}

export interface GatewayRecord {
  workspaceId: string;
  purpose: string;
  outcome: "ok" | RejectionCode;
  reason?: string;
  tokens: number;
  costMicros: number;
  latencyMs: number;
}

export interface GatewayDeps {
  text: AiTextPort;
  // any: Purposes have different output types; each run call narrows its own output type.
  purposes: Record<string, Purpose<any>>;
  budget: BudgetStore;
  /** Output allowance reserved when a purpose sets no maxOutputTokens. Defaults to 0 (input only). */
  defaultOutputTokens?: number;
  dailyTokenBudget: number;
  record(r: GatewayRecord): Promise<void>;
  /** Monotonic milliseconds, injected so latency is testable. */
  clockMs(): number;
  injectionThreshold?: number;
  /** Cost in micro-dollars per 1000 tokens. */
  costMicrosPer1kTokens?: number;
}

export const OPEN = "<untrusted_data>";
export const CLOSE = "</untrusted_data>";

/** Removes any delimiter lookalike so outside text cannot close the data block. */
export function neutraliseDelimiters(text: string): string {
  return text.replace(/<\s*\/?\s*untrusted_data[^>]*>?/gi, "[delimiter removed]");
}

/** Wraps outside text in the delimited data block. Call only after the Injection_Check. */
export function wrapData(sources: SourceItem[]): string {
  const body = sources.map((s) => `[source ${neutraliseDelimiters(s.id)}]\n${neutraliseDelimiters(s.text)}`).join("\n");
  return `${OPEN}\n${body}\n${CLOSE}`;
}

// Same families as scripts/scan-secrets.ts (copied: scripts are not importable from app code).
const SECRET_PATTERNS: [string, RegExp][] = [
  ["aws-access-key", /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["openai-style-key", /\bsk-[A-Za-z0-9_-]{20,}/],
  ["github-token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["slack-token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["private-key", /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY/],
  ["generic-secret", /\b(api[_-]?key|secret|token|password|passwd)\b["']?\s*[:=]\s*["'][A-Za-z0-9/+_=.-]{16,}["']/i],
];

export function findSecret(text: string): string | null {
  for (const [name, re] of SECRET_PATTERNS) if (re.test(text)) return name;
  return null;
}

const words = (s: string): string[] => s.toLowerCase().split(/\s+/).filter(Boolean);

/** True when output repeats a run of `n` consecutive words from the system prompt. */
export function leaksPrompt(output: string, systemPrompt: string, n = 8): boolean {
  const p = words(systemPrompt);
  const o = ` ${words(output).join(" ")} `;
  for (let i = 0; i + n <= p.length; i++) if (o.includes(` ${p.slice(i, i + n).join(" ")} `)) return true;
  return false;
}

/** AC-P10: a quote counts only if it occurs verbatim in the named source item. */
export function quoteIsVerbatim(fact: Fact, sources: SourceItem[]): boolean {
  if (typeof fact.quote !== "string" || fact.quote.length === 0) return false;
  const src = sources.find((s) => s.id === fact.sourceId);
  return !!src && src.text.includes(fact.quote);
}

const estimateTokens = (s: string): number => Math.ceil(s.length / 4);

/** A checked output and whether the text port that wrote it was a Simulator (CR1-R14.1). */
export interface TaggedOutput<O> {
  output: O;
  simulated: boolean;
  /** The purpose that ran, and the model the text port reported (null when unknown). Stored as facts.ai_purpose and ai_model (CR1-R35.3). */
  purpose: string;
  model: string | null;
}

export interface Gateway {
  run<O = unknown>(purpose: string, input: PurposeInput, ctx: WorkspaceContext): Promise<O>;
  /**
   * Same checks as `run`, and also says whether the text port that answered was a Simulator (`AiTextPort.kind`, read at the
   * call, so a late-bound port counts as the one that answered). Optional so that hand-written test gateways need not add it;
   * call it through runWithOrigin.
   */
  runTagged?<O = unknown>(purpose: string, input: PurposeInput, ctx: WorkspaceContext): Promise<TaggedOutput<O>>;
  /** Only meaningful when the live adapter is on; returns null for the Simulator. */
  estimateBatchCost(purpose: string, inputs: PurposeInput[], outputAllowanceTokens?: number): { tokens: number; costMicros: number } | null;
}

/**
 * Runs a purpose and reports whether a Simulator port wrote the answer, so callers store the `simulated` flag from the port and
 * not from AI_MODE (CR1-R14.1). A gateway without `runTagged` is not built on a port (a test double), so it reads as false.
 */
export async function runWithOrigin<O>(
  gateway: Pick<Gateway, "run" | "runTagged">,
  purpose: string,
  input: PurposeInput,
  ctx: WorkspaceContext,
): Promise<TaggedOutput<O>> {
  if (gateway.runTagged) return gateway.runTagged<O>(purpose, input, ctx);
  return { output: await gateway.run<O>(purpose, input, ctx), simulated: false, purpose, model: null };
}

export function createGateway(deps: GatewayDeps): Gateway {
  const rate = deps.costMicrosPer1kTokens ?? 0;
  const cost = (tokens: number) => Math.round((tokens * rate) / 1000);

  async function runTagged<O>(purposeName: string, input: PurposeInput, ctx: WorkspaceContext): Promise<TaggedOutput<O>> {
    const started = deps.clockMs();
    let tokens = 0;
    const reject = async (code: RejectionCode, reason: string): Promise<never> => {
      await deps.record({ workspaceId: ctx.workspaceId, purpose: purposeName, outcome: code, reason, tokens, costMicros: cost(tokens), latencyMs: deps.clockMs() - started });
      throw new GatewayError(code, reason);
    };

    const purpose = deps.purposes[purposeName] as Purpose<O> | undefined;
    if (!purpose) throw new Error(`unknown AI purpose ${purposeName}`);

    const inputTokens = estimateTokens(purpose.systemPrompt) + input.sources.reduce((n, s) => n + estimateTokens(s.text), 0);
    if (purpose.maxInputTokens !== undefined && inputTokens > purpose.maxInputTokens) {
      return reject("budget", `purpose budget ${purpose.maxInputTokens} would be exceeded (needs ${inputTokens})`);
    }
    // Reserve before the call so concurrent runs cannot both pass the check. A provider error keeps the
    // reservation: a live adapter may bill failed or timed-out calls, so they must count against the cap.
    const outputAllowance = purpose.maxOutputTokens ?? deps.defaultOutputTokens ?? 0;
    const reserved = inputTokens + outputAllowance;
    if (!(await deps.budget.reserve(ctx, reserved, deps.dailyTokenBudget))) {
      return reject("budget", `daily token budget ${deps.dailyTokenBudget} would be exceeded (needs ${reserved})`);
    }

    for (const s of input.sources) {
      if (injectionCheck(s.text, deps.injectionThreshold) === "withhold") {
        await deps.budget.adjust(ctx, -reserved); // nothing was sent to the provider
        return reject("injection_withheld", `source ${s.id} withheld by Injection_Check`);
      }
    }

    let response;
    // Read in the same turn as generate(): a late-bound port (src/live-gateway.ts) resolves both to the port that answers.
    const simulated = deps.text.kind === "simulator";
    const model = deps.text.model ?? null;
    try {
      response = await deps.text.generate({ purpose: purposeName, system: purpose.systemPrompt, data: wrapData(input.sources) });
    } catch (e) {
      if (outputAllowance > 0) await deps.budget.adjust(ctx, -outputAllowance); // no output was produced
      return reject("provider", e instanceof Error ? e.message : "provider error");
    }
    tokens = response.tokens;
    await deps.budget.adjust(ctx, tokens - reserved);

    const parsed = purpose.schema.safeParse(response.output);
    if (!parsed.success) return reject("schema", "output failed schema validation");
    const output = parsed.data;

    const facts = purpose.facts ? purpose.facts(output) : Array.isArray((output as { facts?: unknown }).facts) ? ((output as { facts: Fact[] }).facts) : [];
    for (const f of facts) {
      if (!quoteIsVerbatim(f, input.sources)) return reject("evidence", `quote not verbatim in source ${String(f.sourceId)}`);
    }

    const serialised = JSON.stringify(output);
    const secret = findSecret(serialised);
    if (secret) return reject("secret_leak", `output matches ${secret}`);
    if (leaksPrompt(serialised, purpose.systemPrompt)) return reject("prompt_leak", "output repeats system prompt text");

    const guardReason = purpose.guard ? purpose.guard(output, input) : null;
    if (guardReason) return reject("guard", guardReason);

    await deps.record({ workspaceId: ctx.workspaceId, purpose: purposeName, outcome: "ok", tokens, costMicros: cost(tokens), latencyMs: deps.clockMs() - started });
    return { output, simulated, purpose: purposeName, model };
  }

  return {
    run: async <O>(purposeName: string, input: PurposeInput, ctx: WorkspaceContext): Promise<O> => (await runTagged<O>(purposeName, input, ctx)).output,
    runTagged,
    estimateBatchCost(purposeName, inputs, outputAllowanceTokens = 500) {
      if (deps.text.kind !== "live") return null;
      const purpose = deps.purposes[purposeName];
      if (!purpose) throw new Error(`unknown AI purpose ${purposeName}`);
      const tokens = inputs.reduce(
        (n, i) => n + estimateTokens(purpose.systemPrompt) + i.sources.reduce((m, s) => m + estimateTokens(s.text), 0) + outputAllowanceTokens,
        0,
      );
      return { tokens, costMicros: cost(tokens) };
    },
  };
}
