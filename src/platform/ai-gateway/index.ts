// AI_Gateway (AC-R28.3, AC-R28.5, AC-R28.8, AC-R31.1, AC-R31.3a, AC-R31.3b, AC-R31.4).
// Every model call goes through run(). Dependency-free: Schema is structural (Zod-compatible).
import { now as clockNow, type WorkspaceContext } from "../clock/index.ts";
import { injectionCheck } from "../injection-check/index.ts";
import type { AiTextPort } from "../ports/index.ts";
import type { BudgetRefusal, ReserveAnswer } from "./budget-contracts.ts";
import { InsideJobTransaction } from "../jobs/index.ts";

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
  /** Set when the budget store refused (code "budget"): which limit and when it resets (CR2-R16.3). Null otherwise. */
  readonly refusal: BudgetRefusal | null;
  constructor(code: RejectionCode, detail: string, refusal: BudgetRefusal | null = null) {
    super(`ai gateway refused (${code}): ${detail}`);
    this.name = "GatewayError";
    this.code = code;
    this.refusal = refusal;
  }
}

/** One model call that answered, as the AI usage detail counts it (CR-A01, migration 0031 ai_usage_calls). */
export interface AiCall {
  purpose: string;
  /** The id the port reported, "simulator" for a Simulator, or "unknown". */
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface BudgetStore {
  /**
   * Atomically adds `tokens` to today's use when the total stays within `cap` and the plan's limits. Answers exactly `true`
   * when reserved; otherwise adds nothing and answers the BudgetRefusal (CR2-R16.3), or `false` from a store that cannot say
   * which limit refused (hand-written test stores). Callers must test `=== true`: a refusal is an object, so it is truthy.
   */
  reserve(ctx: WorkspaceContext, tokens: number, cap: number, at?: Date): Promise<ReserveAnswer | false>;
  /** Corrects today's use by a signed delta, for example actual minus reserved tokens, or a refund. */
  adjust(ctx: WorkspaceContext, delta: number, at?: Date): Promise<void>;
  /**
   * Adds one answered call to today's usage per purpose and model (CR-A01). Optional so that hand-written test stores need
   * not add it; the Postgres store always has it.
   */
  recordCall?(ctx: WorkspaceContext, call: AiCall, at?: Date): Promise<void>;
  // `at` (CR2-R38.1, CR-A02): the instant the Gateway read once at the start of the call. Every write of one call counts on the
  // day of `at`, so a call that runs across midnight reserves, corrects and records on the same day. Absent: the store's clock.
}

export interface GatewayRecord {
  workspaceId: string;
  purpose: string;
  outcome: "ok" | RejectionCode;
  reason?: string;
  /** Logged as counts: `tokens`, `inputTokens` and `outputTokens` are safe log keys (src/platform/log, CR-A01). */
  tokens: number;
  costMicros: number;
  latencyMs: number;
  /** Set once the provider answered: the model and the split of `tokens` (CR-A01). */
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  /** Estimated cost in rupees at the configured rates (AI_COST_PER_1K_INPUT_INR, AI_COST_PER_1K_OUTPUT_INR); 0 for a Simulator. */
  costInr?: number;
}

/** Rupees per 1,000 tokens for the configured model (CR-A01). Both default to 0. */
export interface AiCostRates {
  inputPer1kInr: number;
  outputPer1kInr: number;
}

export const SIMULATOR_MODEL = "simulator";
export const UNKNOWN_MODEL = "unknown";

/**
 * Estimated cost of one call in rupees, rounded to 1/10,000 of a rupee. A Simulator answer costs nothing whatever the rates,
 * because no model was called. Negative or non-finite rates count as 0.
 */
export function aiCostInr(model: string, inputTokens: number, outputTokens: number, rates: AiCostRates | undefined): number {
  if (!rates || model === SIMULATOR_MODEL) return 0;
  const rate = (r: number) => (Number.isFinite(r) && r > 0 ? r : 0);
  const n = (t: number) => (Number.isFinite(t) && t > 0 ? t : 0);
  return Math.round(((n(inputTokens) * rate(rates.inputPer1kInr) + n(outputTokens) * rate(rates.outputPer1kInr)) / 1000) * 10_000) / 10_000;
}

/**
 * The input and output tokens of one answer. The provider's own split is used when it adds up to the total; otherwise the
 * input is the Gateway's estimate (capped at the total) and the rest is output.
 */
export function splitTokens(r: { tokens: number; inputTokens?: number; outputTokens?: number }, estimatedInput: number): { inputTokens: number; outputTokens: number } {
  const total = Number.isFinite(r.tokens) && r.tokens > 0 ? Math.trunc(r.tokens) : 0;
  const i = r.inputTokens;
  const o = r.outputTokens;
  if (typeof i === "number" && typeof o === "number" && Number.isInteger(i) && Number.isInteger(o) && i >= 0 && o >= 0 && i + o === total) return { inputTokens: i, outputTokens: o };
  const input = Math.min(total, Math.max(0, Math.trunc(estimatedInput)));
  return { inputTokens: input, outputTokens: total - input };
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
  /** The Clock (workspace time, demo offset included), read once per call for the budget day. Defaults to the clock module. */
  now?: (ctx: WorkspaceContext) => Date;
  injectionThreshold?: number;
  /** Cost in micro-dollars per 1000 tokens. */
  costMicrosPer1kTokens?: number;
  /** Rupees per 1,000 input and output tokens, from config (CR-A01). */
  costRates?: AiCostRates;
  /**
   * CR2-P9 (W3-L1): answers true while a database transaction is open on the caller's call chain. Then the call is refused
   * with InsideJobTransaction before anything is reserved or sent, so no transaction (and no row lock of the budget) is held
   * across a model call. The Worker passes jobTransactionOpen from src/platform/jobs.
   */
  transactionOpen?: () => boolean;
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
    // The day is computed once per call (CR2-R38.1, CR-A02): reserve, adjust and recordCall all count on the day of `at`.
    const at = (deps.now ?? clockNow)(ctx);
    let tokens = 0;
    // Set once the provider answered, so every record after that names the model and the token split (CR-A01).
    let usage: Pick<GatewayRecord, "model" | "inputTokens" | "outputTokens" | "costInr"> = {};
    const reject = async (code: RejectionCode, reason: string, refusal: BudgetRefusal | null = null): Promise<never> => {
      await deps.record({ workspaceId: ctx.workspaceId, purpose: purposeName, outcome: code, reason, tokens, costMicros: cost(tokens), latencyMs: deps.clockMs() - started, ...usage });
      throw new GatewayError(code, reason, refusal);
    };

    const purpose = deps.purposes[purposeName] as Purpose<O> | undefined;
    if (!purpose) throw new Error(`unknown AI purpose ${purposeName}`);
    if (deps.transactionOpen?.()) throw new InsideJobTransaction(`AI purpose ${purposeName}`);

    const inputTokens = estimateTokens(purpose.systemPrompt) + input.sources.reduce((n, s) => n + estimateTokens(s.text), 0);
    if (purpose.maxInputTokens !== undefined && inputTokens > purpose.maxInputTokens) {
      return reject("budget", `purpose budget ${purpose.maxInputTokens} would be exceeded (needs ${inputTokens})`);
    }
    // Reserve before the call so concurrent runs cannot both pass the check. A provider error keeps the
    // reservation: a live adapter may bill failed or timed-out calls, so they must count against the cap.
    const outputAllowance = purpose.maxOutputTokens ?? deps.defaultOutputTokens ?? 0;
    const reserved = inputTokens + outputAllowance;
    const answer = await deps.budget.reserve(ctx, reserved, deps.dailyTokenBudget, at);
    if (answer !== true) {
      const refusal = answer === false ? null : answer;
      return reject(
        "budget",
        refusal
          ? `${refusal.limit} token budget would be exceeded (needs ${reserved}); it resets at ${refusal.resetsAt.toISOString()}`
          : `daily token budget ${deps.dailyTokenBudget} would be exceeded (needs ${reserved})`,
        refusal,
      );
    }

    for (const s of input.sources) {
      if (injectionCheck(s.text, deps.injectionThreshold) === "withhold") {
        await deps.budget.adjust(ctx, -reserved, at); // nothing was sent to the provider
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
      if (outputAllowance > 0) await deps.budget.adjust(ctx, -outputAllowance, at); // no output was produced
      return reject("provider", e instanceof Error ? e.message : "provider error");
    }
    // A provider that did not report its usage (0, negative or not a number; src/platform/ai-live/bedrock.ts usageOf) is
    // counted at the reserved amount, never refunded to nothing (CR2-R38.1, CR-A03).
    const reported = Number.isFinite(response.tokens) && response.tokens > 0;
    tokens = reported ? Math.trunc(response.tokens) : reserved;
    await deps.budget.adjust(ctx, tokens - reserved, at);
    // The tokens were spent whatever the checks below decide, so the call is counted per purpose and model now (CR-A01).
    const split = splitTokens(reported ? response : { tokens }, inputTokens);
    const usedModel = model ?? (simulated ? SIMULATOR_MODEL : UNKNOWN_MODEL);
    usage = { model: usedModel, ...split, costInr: aiCostInr(usedModel, split.inputTokens, split.outputTokens, deps.costRates) };
    await deps.budget.recordCall?.(ctx, { purpose: purposeName, model: usedModel, ...split }, at);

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

    await deps.record({ workspaceId: ctx.workspaceId, purpose: purposeName, outcome: "ok", tokens, costMicros: cost(tokens), latencyMs: deps.clockMs() - started, ...usage });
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
