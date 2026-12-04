// Postgres reader for the Today page: per-Person next-action facts, plus the review and draft counts (CR1-R5), and the KPI
// values of the Today header (CR1-R29.2: quoted value, hot captures in 72 h, blocked or withdrawn), and the reminders that a
// "sent" Outcome created (CR1-R32.5: Today reads Outcomes through the next_actions they write). Reads only. Basis comes from the Consent_Gate (the one authority), so a Person with no Basis reads as "ask first", never as a follow-up.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { createConsentGate } from "../modules/consent/gate/index.ts";
import { createPgConsentStore } from "../modules/consent/ledger/pg-store.ts";
import { createPgOpportunityStore } from "../modules/revival/pg-store.ts";
import { loadWorkspaceContext } from "../modules/scheduler-jobs/pg-store.ts";
import { createPgRevivalStore } from "../job-deps.ts";
import { FOLLOW_UP_WEEK_DAYS, todaySummary, type TodayPersonFacts, type TodayStore } from "../modules/today/index.ts";
import { STAGES, type Opportunity } from "../modules/revival/index.ts";
import { dueOnAfter, SENT_REMINDER_NOTE, SENT_REMINDER_REASON } from "../modules/outcomes/index.ts";
import { DEFAULT_UTC_OFFSET_MINUTES } from "../modules/next-action/step.ts";
import { personFacts, quoteBacksValue, type PersonRaw, type PriceEvidence, type TodayDashboard, type TodayReminder } from "./today.ts";
import { LISTED_PERSON_SQL } from "../modules/identity/pg-store.ts";
import { now } from "../platform/clock/index.ts";
import { HOT_WINDOW_DAYS } from "../modules/next-action/index.ts";
import { countReviewWaiting } from "./review-store.ts";
import { countRevivalCandidates, lastDraftTimes } from "./revival-store.ts";
import type { WorkspaceContext } from "../platform/clock/index.ts";
import type { Reminder } from "../modules/next-action/contracts.ts";
import { addDays, createReminderService, reminderToday, type ReminderFilter } from "../modules/next-action/reminders.ts";
import { createPgReminderStore } from "../modules/next-action/reminders-pg-store.ts";
import { WEEK_DAYS } from "../modules/next-action/calendar.ts";
import type { TodayUserReminders } from "./today-reminders.ts";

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

/** CR1-R29.2: the "Hot Expo captures (under 72 h)" window, the Next_Action_Engine's hot window in hours. */
export const HOT_KPI_HOURS = HOT_WINDOW_DAYS * 24;

/**
 * CR1-R29.2: a price Fact counts as a deal's Evidence when it is not rejected and is either confirmed in Review or a pipeline
 * Fact accepted at high or medium confidence (the rule ACCEPTED_SQL applies; a low one waits in the Review_Queue), and it has
 * a quote. It belongs to the deal's person directly (facts.person_id) or through a source item of one of the person's
 * interactions (pipeline Facts carry source_ref, the source item id without dashes, and no person). Each element also says
 * whether a Simulator read the Fact (`simulated`), for the pipeline board's evidence peek (src/views/pipeline-board-store.ts).
 * Use it in a query over `opportunities o`.
 */
export const PRICE_EVIDENCE_SQL =
  "COALESCE((SELECT jsonb_agg(jsonb_build_object('value', f.value #>> '{}', 'quote', f.quote, 'simulated', f.simulated) ORDER BY f.id) FROM facts f " +
  "WHERE f.workspace_id = o.workspace_id AND f.kind = 'price' AND f.quote IS NOT NULL AND btrim(f.quote) <> '' " +
  "AND f.status <> 'rejected' AND (f.status = 'confirmed' OR f.confidence_label IN ('high', 'medium')) " +
  "AND (f.person_id = o.person_id OR EXISTS (SELECT 1 FROM interactions i WHERE i.workspace_id = o.workspace_id AND i.person_id = o.person_id " +
  "AND i.source_item_id IS NOT NULL AND f.source_ref IN (i.source_item_id::text, replace(i.source_item_id::text, '-', ''))))), '[]'::jsonb)";

const evidenceOf = (v: unknown): PriceEvidence[] =>
  (Array.isArray(v) ? v : []).map((e: unknown) => {
    const o = (e ?? {}) as Record<string, unknown>;
    return { value: typeof o.value === "string" ? o.value : "", quote: typeof o.quote === "string" ? o.quote : "" };
  });

/** The Today store: the summary counts (TodayStore) plus the KPI reads of CR1-R29.2. Reads only. */
export interface PgTodayStore extends TodayStore {
  /**
   * The quoted value of open rupee deals (stage new to negotiating, value above 0, currency INR or unset) of the given people,
   * in paise, counting a deal only when a price Fact with a quote states its amount (quoteBacksValue). The caller passes the
   * active people with a valid follow_up basis, as the Consent_Gate decided them (loadPersonFacts).
   */
  quotedValue(workspaceId: string, basisPersonIds: readonly string[]): Promise<{ minor: number; deals: number }>;
  /** Captures tagged hot in the HOT_KPI_HOURS up to `at` (the Workspace clock), both ends included, as hotCaptureTimes. */
  hotCaptures72h(workspaceId: string, at: Date): Promise<number>;
  /**
   * People whose drafting is blocked: listed people (not merged away, not mention-only), not erased, who are withdrawn
   * (people.status, set by a full withdrawal) or whose newest Draft is blocked (a withdrawal blocked it while it waited, or
   * the Consent_Gate refused it when it was made). Each person counts once. A newer Draft after a blocked one clears it.
   */
  blockedCount(workspaceId: string): Promise<number>;
  workspaceName(workspaceId: string): Promise<string>;
  /**
   * CR1-R32.5: the open reminders a "sent" Outcome created (next_actions with SENT_REMINDER_REASON), due on or before `until`
   * (a local YYYY-MM-DD), for listed active people, earliest first, at most REMINDERS_LIMIT. A later replied, won or lost
   * Outcome closes the reminder, so it leaves the list.
   */
  remindersDue(workspaceId: string, until: string): Promise<TodayReminder[]>;
}

/** Today lists at most this many reminders. */
export const REMINDERS_LIMIT = 50;

export function createPgTodayStore(client: TxClient): PgTodayStore {
  const count = (ws: string, sql: string, params: unknown[] = [ws]): Promise<number> =>
    withWorkspace(client, ws, async (tx) => Number(rowsOf(await tx.query(sql, params))[0]?.n ?? 0));
  return {
    // CR1-R5.1: the same open items and duplicate proposals /review lists.
    reviewsWaiting: (ws) => countReviewWaiting(client, ws),
    draftsWaiting: (ws) => count(ws, "SELECT count(*) AS n FROM drafts WHERE workspace_id = $1::uuid AND status = 'waiting'"),
    people: async (ws) => (await loadPersonFacts(client, ws)).facts,
    // CR2-R31.3: the deals /revival lists, through the same count.
    revivalCandidates: (ws, system) => countRevivalCandidates(client, ws, system),
    quotedValue: async (ws, basisPersonIds) => {
      if (basisPersonIds.length === 0) return { minor: 0, deals: 0 };
      const rows = await withWorkspace(client, ws, async (tx) =>
        rowsOf(
          await tx.query(
            `SELECT o.id, o.value_minor, ${PRICE_EVIDENCE_SQL} AS evidence FROM opportunities o ` +
              "WHERE o.workspace_id = $1::uuid AND o.stage = ANY($2::text[]) AND o.value_minor > 0 AND (o.currency IS NULL OR o.currency = 'INR') " +
              "AND o.person_id = ANY($3::uuid[]) ORDER BY o.id",
            [ws, [...STAGES], [...basisPersonIds]],
          ),
        ),
      );
      let minor = 0;
      let deals = 0;
      for (const r of rows) {
        const value = Number(r.value_minor);
        if (!quoteBacksValue(value, evidenceOf(r.evidence))) continue;
        minor += value;
        deals++;
      }
      return { minor, deals };
    },
    hotCaptures72h: (ws, at) =>
      count(
        ws,
        "SELECT count(*) AS n FROM captures WHERE workspace_id = $1::uuid AND tag = 'hot' AND captured_at >= $2::timestamptz AND captured_at <= $3::timestamptz",
        [ws, new Date(at.getTime() - HOT_KPI_HOURS * 3_600_000).toISOString(), at.toISOString()],
      ),
    blockedCount: (ws) =>
      count(
        ws,
        `SELECT count(*) AS n FROM people p WHERE p.workspace_id = $1::uuid AND p.status <> 'erased' AND ${LISTED_PERSON_SQL} AND (p.status = 'withdrawn' OR ` +
          "(SELECT d.status FROM drafts d WHERE d.workspace_id = p.workspace_id AND d.person_id = p.id ORDER BY d.created_at DESC, d.id DESC LIMIT 1) = 'blocked')",
      ),
    workspaceName: (ws) =>
      withWorkspace(client, ws, async (tx) => String(rowsOf(await tx.query("SELECT name FROM workspaces WHERE id = $1::uuid", [ws]))[0]?.name ?? "")),
    remindersDue: (ws, until) =>
      withWorkspace(client, ws, async (tx) =>
        rowsOf(
          await tx.query(
            "SELECT n.person_id, to_char(n.due_on, 'YYYY-MM-DD') AS due_on, p.display_name FROM next_actions n " +
              "JOIN people p ON p.id = n.person_id AND p.workspace_id = n.workspace_id " +
              `WHERE n.workspace_id = $1::uuid AND n.status = 'open' AND n.reason = $2 AND n.due_on IS NOT NULL AND n.due_on <= $3::date AND p.status = 'active' AND ${LISTED_PERSON_SQL} ` +
              // Since W2-B5 "I sent it" also writes a reminder (SENT_REMINDER_NOTE), listed with Done and Snooze among the user's
              // reminders; this legacy line then stays off Today so the same reminder is not shown twice (Wave 2 integration).
              "AND NOT EXISTS (SELECT 1 FROM reminders r WHERE r.workspace_id = n.workspace_id AND r.person_id = n.person_id AND r.done_at IS NULL AND r.note = $5) " +
              "ORDER BY n.due_on, p.display_name, n.id LIMIT $4",
            [ws, SENT_REMINDER_REASON, until, REMINDERS_LIMIT, SENT_REMINDER_NOTE],
          ),
        ).map((r) => ({ personId: String(r.person_id), name: String(r.display_name), dueOn: String(r.due_on) })),
      ),
  };
}

/**
 * Everything the Today page shows (CR1-R29): the summary counts and the four KPI values. The per-Person facts (and the
 * Consent_Gate calls) are read once and shared by the summary and the quoted value.
 */
export async function loadTodayDashboard(client: TxClient, ws: string, opts: UserReminderReads = {}): Promise<TodayDashboard> {
  const ctx = await loadWorkspaceContext(client, ws);
  const store = createPgTodayStore(client);
  const loaded = await loadPersonFacts(client, ws);
  const summary = await todaySummary({ ...store, people: async () => loaded.facts }, ctx);
  const basis = loaded.raw.filter((p) => p.status === "active" && p.hasFollowUpBasis).map((p) => p.personId);
  // CR1-R32.5: reminders due by the end of the follow-up week, in the Workspace's local calendar.
  const at = now(ctx);
  const today = dueOnAfter(at, 0, DEFAULT_UTC_OFFSET_MINUTES);
  const [quoted, hotCaptures72h, blockedCount, workspaceName, reminders, userReminders] = await Promise.all([
    store.quotedValue(ws, basis),
    store.hotCaptures72h(ws, at),
    store.blockedCount(ws),
    store.workspaceName(ws),
    store.remindersDue(ws, dueOnAfter(at, FOLLOW_UP_WEEK_DAYS, DEFAULT_UTC_OFFSET_MINUTES)),
    loadUserReminders(client, ctx, opts),
  ]);
  return {
    summary,
    kpis: { workspaceName, quotedValueMinor: quoted.minor, quotedDeals: quoted.deals, hotCaptures72h, blockedCount },
    reminders: { today, items: reminders },
    userReminders,
  };
}

/** Today in the workspace for the reminder rules (the Clock with clock_offset_days, in workspaces.timezone): the form's dates. */
export async function reminderTodayFor(client: TxClient, ws: string): Promise<string> {
  const ctx = await loadWorkspaceContext(client, ws);
  return reminderToday(ctx, await createPgReminderStore(client).timeZone(ws));
}

/** How Today reads the user's reminders: the reminder service's list (listReminders) and its "today". Injected in tests. */
export interface UserReminderReads {
  list?: (filter: ReminderFilter, ctx: WorkspaceContext) => Promise<Reminder[]>;
  today?: (ctx: WorkspaceContext) => Promise<string>;
}

/**
 * CR2-R21.1: the user's open reminders due by the end of the week (today + 6), overdue first, through the reminder service
 * (the same rules as listReminders, on this client), with each person's display name and whether they withdrew. A reminder
 * whose person is erased has no row left (erase_person deletes it); one whose person cannot be read is left out.
 */
export async function loadUserReminders(client: TxClient, ctx: WorkspaceContext, opts: UserReminderReads = {}): Promise<TodayUserReminders> {
  const pgStore = createPgReminderStore(client);
  const service = createReminderService({ store: pgStore });
  const today = opts.today ? await opts.today(ctx) : reminderToday(ctx, await pgStore.timeZone(ctx.workspaceId));
  const list = opts.list ?? ((f: ReminderFilter, c: WorkspaceContext) => service.list(f, c));
  const rows = await list({ dueBefore: addDays(today, WEEK_DAYS - 1) }, ctx);
  if (rows.length === 0) return { today, items: [] };
  const people = await withWorkspace(client, ctx.workspaceId, async (tx) =>
    rowsOf(
      await tx.query("SELECT id::text AS id, display_name, status FROM people WHERE workspace_id = $1::uuid AND id = ANY($2::uuid[]) AND status <> 'erased'", [
        ctx.workspaceId,
        [...new Set(rows.map((r) => r.personId))],
      ]),
    ),
  );
  const byId = new Map(people.map((p) => [String(p.id).toLowerCase(), p]));
  const items = rows.flatMap((reminder) => {
    const p = byId.get(reminder.personId.toLowerCase());
    return p ? [{ reminder, name: String(p.display_name ?? ""), withdrawn: String(p.status) === "withdrawn" }] : [];
  });
  return { today, items };
}
