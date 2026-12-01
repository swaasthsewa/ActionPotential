// Postgres reader for the Today page: per-Person next-action facts, plus the review and draft counts. UNVERIFIED: written without a database.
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

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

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
        await tx.query("SELECT value #>> '{}' AS v FROM facts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND kind = 'promise_due' AND status <> 'rejected'", [ws, r.id]),
      )
        .map((x) => String(x.v))
        .filter((v) => ISO_DATE.test(v) && !Number.isNaN(new Date(v).getTime()));
      out.push({
        personId: String(r.id),
        status: r.status as PersonRaw["status"],
        minor: r.minor_flag === true,
        withdrawnAt: r.withdrawn_at == null ? null : iso(r.withdrawn_at),
        hasFollowUpBasis: false,
        lastDirection: r.last_dir === "inbound" || r.last_dir === "outbound" ? r.last_dir : null,
        promiseDueDates: promises,
      });
    }
    return out;
  });
  // The gate opens its own scoped transaction, so it runs after the read above has closed.
  for (const p of raw) {
    if (p.status !== "active") continue;
    for (const channel of ["whatsapp", "email"] as const) {
      if ((await gate.allow({ personId: p.personId, purpose: "follow_up", channel }, ctx)).allowed) p.hasFollowUpBasis = true;
    }
  }
  const opportunities = await createPgRevivalStore(client).listOpen(ws);
  const stallReasons: Record<string, string | null> = {};
  for (const s of await createPgOpportunityStore(client).listOpen(ws)) stallReasons[s.id] = s.stallReason;
  return { raw, facts: personFacts(raw, { opportunities, stallReasons, ctx }), opportunities };
}

export function createPgTodayStore(client: TxClient): TodayStore {
  const count = (ws: string, sql: string): Promise<number> =>
    withWorkspace(client, ws, async (tx) => Number(rowsOf(await tx.query(sql, [ws]))[0]?.n ?? 0));
  return {
    reviewsWaiting: (ws) => count(ws, "SELECT count(*) AS n FROM review_items WHERE workspace_id = $1::uuid"),
    draftsWaiting: (ws) => count(ws, "SELECT count(*) AS n FROM drafts WHERE workspace_id = $1::uuid AND status = 'waiting'"),
    people: async (ws) => (await loadPersonFacts(client, ws)).facts,
  };
}
