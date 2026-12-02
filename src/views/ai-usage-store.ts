// Postgres reads for the /admin AI usage tab (CR-01 task 52.4, CR1-R51.2). One workspace transaction, reads only, RLS scoped.
// ai_usage holds tokens per UTC day (the Gateway's budget store, migration 0004); ai_usage_calls (migration 0031, CR-A01) holds the
// input and output tokens and calls per purpose and model. "Items made" still counts facts by facts.ai_purpose (0024) and drafts.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import type { AiUsageRecord } from "./admin-ai-usage.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const ymd = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/** `from` and `to` are UTC dates (YYYY-MM-DD), both included; `since` is the instant the item counts start at. */
export function loadAiUsage(client: TxClient, ws: string, window: { from: string; to: string; since: string }): Promise<AiUsageRecord> {
  return withWorkspace(client, ws, async (tx) => {
    const days = rowsOf(
      await tx.query("SELECT day::text AS day, tokens FROM ai_usage WHERE workspace_id = $1::uuid AND day BETWEEN $2::date AND $3::date ORDER BY day", [ws, window.from, window.to]),
    ).map((r) => ({ day: ymd(r.day), tokens: Number(r.tokens) }));
    const facts = rowsOf(
      await tx.query(
        "SELECT ai_purpose, count(*) AS n FROM facts WHERE workspace_id = $1::uuid AND ai_purpose IS NOT NULL AND created_at >= $2::timestamptz GROUP BY ai_purpose ORDER BY ai_purpose",
        [ws, window.since],
      ),
    ).map((r) => ({ purpose: String(r.ai_purpose), count: Number(r.n) }));
    const d = rowsOf(
      await tx.query("SELECT count(*) AS n, count(*) FILTER (WHERE simulated) AS simulated FROM drafts WHERE workspace_id = $1::uuid AND created_at >= $2::timestamptz", [ws, window.since]),
    )[0];
    const purposes = rowsOf(
      await tx.query(
        "SELECT purpose, model, sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens, sum(calls) AS calls FROM ai_usage_calls " +
          "WHERE workspace_id = $1::uuid AND day BETWEEN $2::date AND $3::date GROUP BY purpose, model ORDER BY purpose, model",
        [ws, window.from, window.to],
      ),
    ).map((r) => ({ purpose: String(r.purpose), model: String(r.model), inputTokens: Number(r.input_tokens), outputTokens: Number(r.output_tokens), calls: Number(r.calls) }));
    return { days, facts, drafts: { total: Number(d?.n ?? 0), simulated: Number(d?.simulated ?? 0) }, purposes };
  });
}

/** A workspace's input and output tokens over all days (ai_usage_calls), for the Kiro Lab run (CR1-R45.3). One transaction. */
export function loadAiTokenTotals(client: TxClient, ws: string): Promise<{ input: number; output: number }> {
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(
      await tx.query("SELECT coalesce(sum(input_tokens), 0) AS input, coalesce(sum(output_tokens), 0) AS output FROM ai_usage_calls WHERE workspace_id = $1::uuid", [ws]),
    )[0];
    return { input: Number(r?.input ?? 0), output: Number(r?.output ?? 0) };
  });
}
