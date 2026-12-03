// Postgres reads of the operator console (CR1-R53.6, CR1-R54.1 to CR1-R54.4, CR1-R54.6, CR1-P9). `client` is connected as
// ap_ops (OPS_DATABASE_URL; tests use SET ROLE ap_ops). ap_ops has no grant on any workspace table, so every cross-workspace
// figure comes from the ops_ definer functions of migration 0035, which return aggregates and workspace-level fields only.
// The heartbeats are read straight from process_heartbeats, and the Operator audit tab (CR1-R54.7) reads ops_audit with the
// operators' emails, all platform tables ap_ops may SELECT. Each call is one autocommitted statement.
import type { TxClient } from "../platform/tenancy/index.ts";
import { PROCESSES, type ProcessName } from "../platform/heartbeat/index.ts";

/** The keys ops_usage returns for every workspace, sorted (migration 0035 says what each counts). */
export const OPS_USAGE_KEYS = ["ai_calls_month", "ai_tokens_month", "captures_month", "events", "imports_month", "mcp_keys", "members"] as const;
export type OpsUsageKey = (typeof OPS_USAGE_KEYS)[number];

export interface OpsWorkspaceSummary {
  id: string;
  name: string;
  /** Null until workspace plans arrive (phase M). */
  planCode: string | null;
  memberCount: number;
  createdAt: Date;
  sandbox: boolean;
  /** A Demo_Copy (it has an expiry). */
  demo: boolean;
}

export interface OpsUsageRow {
  workspaceId: string;
  key: OpsUsageKey;
  value: number;
}

export interface OpsAiUsageRow {
  workspaceId: string;
  /** UTC day, YYYY-MM-DD. */
  day: string;
  purpose: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

export interface OpsStorageRow {
  workspaceId: string;
  bytes: number;
}

export interface OpsJobStat {
  /** The job queue. */
  kind: string;
  state: "queued" | "running" | "done" | "failed";
  count: number;
  /** Seconds since the oldest job of this kind and state was created. */
  oldestAgeSeconds: number;
  /** For the failed state: failures of the last 24 hours by error code. Empty otherwise. */
  failures24h: Record<string, number>;
}

export interface OpsDemoStats {
  count: number;
  /** Seconds since the oldest Demo_Copy was made; null when there is none. */
  oldestAgeSeconds: number | null;
  bytes: number;
}

export interface OpsHeartbeat {
  process: ProcessName;
  instance: string;
  startedAt: Date;
  at: Date;
  commit: string;
}

/** One ops_audit row with the operator's email (operators are not workspace people; CR1-R54.7). */
export interface OpsAuditRow {
  id: string;
  operatorId: string;
  operatorEmail: string;
  action: string;
  targetKind: string;
  targetId: string | null;
  before: unknown;
  after: unknown;
  at: Date;
}

export interface OpsAuditQuery {
  operatorId: string | null;
  /** One action code, for example demo_purge_queued. */
  action: string | null;
  /** UTC days YYYY-MM-DD, both included. */
  from: string | null;
  to: string | null;
  limit: number;
  offset: number;
}

export interface OpsStore {
  workspaceSummary(): Promise<OpsWorkspaceSummary[]>;
  /** `month` is YYYY-MM (UTC). */
  usage(month: string): Promise<OpsUsageRow[]>;
  /** UTC days `from` to `to` inclusive, YYYY-MM-DD, at most 367 days. */
  aiUsage(from: string, to: string): Promise<OpsAiUsageRow[]>;
  storageBytes(): Promise<OpsStorageRow[]>;
  jobStats(): Promise<OpsJobStat[]>;
  demoStats(): Promise<OpsDemoStats>;
  /** The heartbeat rows seen since `since`, newest first (the Health tab: who is up, the commit, the last 24 hours). */
  heartbeats(since: Date): Promise<OpsHeartbeat[]>;
  /** Queues the demo purge job and writes one ops_audit row (CR1-R54.4, CR1-P12). Returns the job id. */
  queueDemoPurge(operatorId: string): Promise<string>;
  /** ops_audit rows newest first, filtered; up to `limit` rows from `offset`, and whether there are more (CR1-R54.7). */
  auditPage(q: OpsAuditQuery): Promise<{ rows: OpsAuditRow[]; hasMore: boolean }>;
  /** The choices of the audit filters: every operator (by email) and every action that has a row. */
  auditChoices(): Promise<{ operators: { id: string; email: string }[]; actions: string[] }>;
}

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] } | undefined)?.rows ?? []) as Row[];

/** A bigint or numeric column arrives as a string; a count is never fractional or beyond 2^53 here. */
const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) throw new Error("the database returned a number that is not finite");
  return n;
};
const text = (v: unknown): string => String(v ?? "");
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));

const ACTION = /^[a-z][a-z0-9_]{1,63}$/;
/** The most audit rows one call returns, and the deepest offset (so a URL cannot ask for a huge scan). */
export const OPS_AUDIT_MAX_LIMIT = 200;
export const OPS_AUDIT_MAX_OFFSET = 100_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isDay(s: string): boolean {
  if (!DAY.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const JOB_STATES: readonly OpsJobStat["state"][] = ["queued", "running", "done", "failed"];
const isUsageKey = (k: string): k is OpsUsageKey => (OPS_USAGE_KEYS as readonly string[]).includes(k);
const isProcess = (p: string): p is ProcessName => (PROCESSES as readonly string[]).includes(p);

function failures(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, n] of Object.entries(v as Record<string, unknown>)) out[k] = num(n);
  return out;
}

export function createOpsPgStore(client: Pick<TxClient, "query">): OpsStore {
  const q = async (sql: string, params?: unknown[]): Promise<Row[]> => rowsOf(await client.query(sql, params));
  return {
    async workspaceSummary() {
      const rows = await q("SELECT id, name, plan_code, member_count, created_at, sandbox, demo FROM ops_workspace_summary()");
      return rows.map((r) => ({
        id: text(r.id),
        name: text(r.name),
        planCode: r.plan_code === null || r.plan_code === undefined ? null : text(r.plan_code),
        memberCount: num(r.member_count),
        createdAt: date(r.created_at),
        sandbox: r.sandbox === true,
        demo: r.demo === true,
      }));
    },

    async usage(month) {
      if (!MONTH.test(month)) throw new Error("the month must be YYYY-MM");
      const rows = await q("SELECT workspace_id, key, value FROM ops_usage($1::date)", [`${month}-01`]);
      const out: OpsUsageRow[] = [];
      for (const r of rows) {
        const key = text(r.key);
        if (isUsageKey(key)) out.push({ workspaceId: text(r.workspace_id), key, value: num(r.value) });
      }
      return out;
    },

    async aiUsage(from, to) {
      if (!isDay(from) || !isDay(to)) throw new Error("the days must be YYYY-MM-DD");
      // day::text keeps the UTC day as written; the pg driver would turn a date into a local-time Date.
      const rows = await q(
        "SELECT workspace_id, day::text AS day, purpose, model, input_tokens, output_tokens, calls FROM ops_ai_usage($1::date, $2::date)",
        [from, to],
      );
      return rows.map((r) => ({
        workspaceId: text(r.workspace_id),
        day: text(r.day),
        purpose: text(r.purpose),
        model: text(r.model),
        inputTokens: num(r.input_tokens),
        outputTokens: num(r.output_tokens),
        calls: num(r.calls),
      }));
    },

    async storageBytes() {
      return (await q("SELECT workspace_id, bytes FROM ops_storage_bytes()")).map((r) => ({ workspaceId: text(r.workspace_id), bytes: num(r.bytes) }));
    },

    async jobStats() {
      const rows = await q("SELECT kind, state, count, extract(epoch FROM oldest_age)::float8 AS oldest_age_seconds, failures_24h FROM ops_job_stats()");
      const out: OpsJobStat[] = [];
      for (const r of rows) {
        const state = text(r.state) as OpsJobStat["state"];
        if (!JOB_STATES.includes(state)) continue;
        out.push({ kind: text(r.kind), state, count: num(r.count), oldestAgeSeconds: Math.max(0, num(r.oldest_age_seconds)), failures24h: failures(r.failures_24h) });
      }
      return out;
    },

    async demoStats() {
      const r = (await q("SELECT count, extract(epoch FROM oldest_age)::float8 AS oldest_age_seconds, bytes FROM ops_demo_stats()"))[0] ?? {};
      const age = r.oldest_age_seconds;
      return { count: num(r.count), oldestAgeSeconds: age === null || age === undefined ? null : Math.max(0, num(age)), bytes: num(r.bytes) };
    },

    async heartbeats(since) {
      const rows = await q("SELECT process, instance, started_at, at, commit FROM process_heartbeats WHERE at >= $1::timestamptz ORDER BY at DESC, process, instance", [since.toISOString()]);
      const out: OpsHeartbeat[] = [];
      for (const r of rows) {
        const process = text(r.process);
        if (isProcess(process)) out.push({ process, instance: text(r.instance), startedAt: date(r.started_at), at: date(r.at), commit: text(r.commit) });
      }
      return out;
    },

    async queueDemoPurge(operatorId) {
      if (!UUID.test(operatorId)) throw new Error("the operator id must be a UUID");
      const id = (await q("SELECT ops_queue_demo_purge($1::uuid) AS job_id", [operatorId]))[0]?.job_id;
      if (typeof id !== "string") throw new Error("the demo purge was not queued");
      return id;
    },

    async auditPage(f) {
      if (f.operatorId !== null && !UUID.test(f.operatorId)) throw new Error("the operator id must be a UUID");
      if (f.action !== null && !ACTION.test(f.action)) throw new Error("the action must be an ops_audit action code");
      if ((f.from !== null && !isDay(f.from)) || (f.to !== null && !isDay(f.to))) throw new Error("the days must be YYYY-MM-DD");
      if (!Number.isInteger(f.limit) || f.limit < 1 || f.limit > OPS_AUDIT_MAX_LIMIT) throw new Error("the limit is out of range");
      if (!Number.isInteger(f.offset) || f.offset < 0 || f.offset > OPS_AUDIT_MAX_OFFSET) throw new Error("the offset is out of range");
      // The days are UTC: from 00:00 UTC of `from` up to (not including) 00:00 UTC of the day after `to`.
      const rows = await q(
        "SELECT a.id, a.operator_id, o.email, a.action, a.target_kind, a.target_id, a.before, a.after, a.at FROM ops_audit a JOIN operators o ON o.id = a.operator_id " +
          "WHERE ($1::uuid IS NULL OR a.operator_id = $1::uuid) AND ($2::text IS NULL OR a.action = $2::text) " +
          "AND ($3::date IS NULL OR a.at >= ($3::date)::timestamp AT TIME ZONE 'UTC') AND ($4::date IS NULL OR a.at < ($4::date + 1)::timestamp AT TIME ZONE 'UTC') " +
          "ORDER BY a.at DESC, a.id DESC LIMIT $5 OFFSET $6",
        [f.operatorId, f.action, f.from, f.to, f.limit + 1, f.offset],
      );
      return {
        hasMore: rows.length > f.limit,
        rows: rows.slice(0, f.limit).map((r) => ({
          id: text(r.id),
          operatorId: text(r.operator_id),
          operatorEmail: text(r.email),
          action: text(r.action),
          targetKind: text(r.target_kind),
          targetId: r.target_id === null || r.target_id === undefined ? null : text(r.target_id),
          before: r.before ?? null,
          after: r.after ?? null,
          at: date(r.at),
        })),
      };
    },

    async auditChoices() {
      const operators = (await q("SELECT id, email FROM operators ORDER BY email, id")).map((r) => ({ id: text(r.id), email: text(r.email) }));
      const actions = (await q("SELECT DISTINCT action FROM ops_audit ORDER BY action")).map((r) => text(r.action));
      return { operators, actions };
    },
  };
}
