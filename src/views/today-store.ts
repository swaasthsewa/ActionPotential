// Postgres reader for the Today page: per-Person next-action facts, plus the review and draft counts (CR1-R5).
// Reads only. Basis comes from the Consent_Gate (the one authority), so a Person with no Basis reads as "ask first", never as a follow-up.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { createConsentGate } from "../modules/consent/gate/index.ts";
import { createPgConsentStore } from "../modules/consent/ledger/pg-store.ts";
import { createPgOpportunityStore } from "../modules/revival/pg-store.ts";
import { loadWorkspaceContext } from "../modules/scheduler-jobs/pg-store.ts";
import { createPgRevivalStore } from "../job-deps.ts";
import type { TodayPersonFacts, TodayStore } from "../modules/today/index.ts";
import type { Opportunity } from "../modules/revival/index.ts";
import { personFacts, type PersonRaw } from "./today.ts";
import { LISTED_PERSON_SQL } from "../modules/identity/pg-store.ts";
import { now } from "../platform/clock/index.ts";
import { HOT_WINDOW_DAYS } from "../modules/next-action/index.ts";
import { countReviewWaiting } from "./review-store.ts";
import { lastDraftTimes } from "./revival-store.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
const DAY_MS = 86_400_000;

/** One page reads at most this many people, newest first. A bigger Workspace needs paging (docs/decisions.md). */
export const TODAY_PEOPLE_LIMIT = 500;

export interface LoadedPeople {
  raw: PersonRaw[];
  facts: TodayPersonFacts[];
  /** Open Opportunities, for the stage shown on the pipeline. */
  opportunities: Opportunity[];
}

/** The per-Person facts the Next_Action_Engine reads. Shared by the Today page and the People and Pipeline pages. */
export async function loadPersonFacts(client: TxClient, ws: string, onlyPersonId?: string): Promise<LoadedPeople> {
  const gate = createConsentGate({ store: createPgConsentStore(client) });
  const ctx = await loadWorkspaceContext(client, ws);
  const raw = await withWorkspace(client, ws, async (tx): Promise<PersonRaw[]> => {
    const rows = rowsOf(
      await tx.query(
        "SELECT p.id, p.status, p.minor_flag, " +
          "(SELECT i.direction FROM interactions i WHERE i.person_id = p.id AND i.workspace_id = p.workspace_id AND i.direction IN ('inbound', 'outbound') ORDER BY i.occurred_at DESC, i.id DESC LIMIT 1) AS last_dir, " +
          "(SELECT max(e.at) FROM consent_events e JOIN consent_receipts r ON r.id = e.receipt_id AND r.workspace_id = e.workspace_id " +
          "WHERE r.person_id = p.id AND r.workspace_id = p.workspace_id AND e.kind = 'withdrawn') AS withdrawn_at " +
          `FROM people p WHERE p.workspace_id = $1::uuid AND ($3::uuid IS NULL OR p.id = $3::uuid) AND ${LISTED_PERSON_SQL} ORDER BY p.created_at DESC, p.id DESC LIMIT $2`,
        [ws, TODAY_PEOPLE_LIMIT, onlyPersonId ?? null],
      ),
    );
    const out: PersonRaw[] = [];
    for (const r of rows) {
      const promises = rowsOf(
        await tx.query("SELECT value #>> '{}' AS v, simulated FROM facts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND kind = 'promise_due' AND status <> 'rejected'", [ws, r.id]),
      ).filter((x) => ISO_DATE.test(String(x.v)) && !Number.isNaN(new Date(String(x.v)).getTime()));
      out.push({
        personId: String(r.id),
        status: r.status as PersonRaw["status"],
        minor: r.minor_flag === true,
        withdrawnAt: r.withdrawn_at == null ? null : iso(r.withdrawn_at),
        hasFollowUpBasis: false,
        lastDirection: r.last_dir === "inbound" || r.last_dir === "outbound" ? r.last_dir : null,
        promiseDueDates: promises.map((x) => String(x.v)),
        promisesSimulated: promises.some((x) => x.simulated === true),
        hotEventTimes: [],
        lastDraftAt: null,
      });
    }
    return out;
  });
  // CR1-R5.2: hot captures and the newest Draft, one batched query each, after the read above has closed.
  const ids = raw.map((p) => p.personId);
  const hot = await hotCaptureTimes(client, ws, ids, now(ctx));
  const drafts = await lastDraftTimes(client, ws, ids);
  for (const p of raw) {
    p.hotEventTimes = hot.get(p.personId) ?? [];
    p.lastDraftAt = drafts.get(p.personId) ?? null;
  }
  // The gate opens its own scoped transaction, so it runs after the read above has closed.
  for (const p of raw) {
    if (p.status !== "active") continue;
    for (const channel of ["whatsapp", "email"] as const) {
      if ((await gate.allow({ personId: p.personId, purpose: "follow_up", channel }, ctx)).allowed) p.hasFollowUpBasis = true;
    }
  }
  const opportunities = await createPgRevivalStore(client).listOpen(ws);
  const stallReasons: Record<string, string | null> = {};
  const stallSimulated = new Set<string>();
  for (const s of await createPgOpportunityStore(client).listOpen(ws)) {
    stallReasons[s.id] = s.stallReason;
    if (s.stallReasonSimulated) stallSimulated.add(s.id);
  }
  return { raw, facts: personFacts(raw, { opportunities, stallReasons, stallSimulated, ctx }), opportunities };
}

/**
 * CR1-R5.2, AC-R9.2.5: when each person was tagged hot at an Event (captures with tag hot linked to the person), within the
 * Next_Action_Engine's hot window ending at `at` (the Clock time). One query for all the people.
 */
export async function hotCaptureTimes(client: TxClient, ws: string, personIds: readonly string[], at: Date): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (personIds.length === 0) return out;
  const from = new Date(at.getTime() - HOT_WINDOW_DAYS * DAY_MS);
  await withWorkspace(client, ws, async (tx) => {
    const rows = rowsOf(
      await tx.query(
        "SELECT person_id, captured_at FROM captures WHERE workspace_id = $1::uuid AND tag = 'hot' AND person_id = ANY($2::uuid[]) " +
          "AND captured_at >= $3::timestamptz AND captured_at <= $4::timestamptz ORDER BY person_id, captured_at DESC, id DESC",
        [ws, [...personIds], from.toISOString(), at.toISOString()],
      ),
    );
    for (const r of rows) {
      const list = out.get(String(r.person_id)) ?? [];
      list.push(iso(r.captured_at));
      out.set(String(r.person_id), list);
    }
  });
  return out;
}

export function createPgTodayStore(client: TxClient): TodayStore {
  const count = (ws: string, sql: string): Promise<number> =>
    withWorkspace(client, ws, async (tx) => Number(rowsOf(await tx.query(sql, [ws]))[0]?.n ?? 0));
  return {
    // CR1-R5.1: the same open items and duplicate proposals /review lists.
    reviewsWaiting: (ws) => countReviewWaiting(client, ws),
    draftsWaiting: (ws) => count(ws, "SELECT count(*) AS n FROM drafts WHERE workspace_id = $1::uuid AND status = 'waiting'"),
    people: async (ws) => (await loadPersonFacts(client, ws)).facts,
  };
}
