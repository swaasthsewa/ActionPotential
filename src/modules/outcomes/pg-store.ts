// Postgres writer for Outcomes (CR1-R32.3, CR1-R32.5, CR1-P2, CR1-P3, AC-R10.5). Column names follow migrations 0003, 0018,
// 0020, 0022, 0023 and 0038. recordOutcome is one workspace transaction with exactly one masked audit row (`draft.outcome`):
//   sent      "I sent it" (CR2-R9.1, CR2-P7): drafts.sent_confirmed_at, the only mark of a sent draft; a Reminder on the day
//             the user chose (1, 3 or 7 days or a date; CR2-R19.2, W2-B5) through scheduleReminder with the member as actor;
//             and, as before, a follow_up next action due that same day (the one open next action per person, migration 0020);
//   replied   the pasted reply as an inbound interaction quoting a Source_Item, clear_no set by isClearNo (the importers' rule);
//   clear_no  an inbound interaction with clear_no = true, so revival refuses the deal (reviveChecks, CR1-P2);
//   won       the deal's stage `won` with the value the user confirmed, closed_at and a stage history row;
//   lost      the deal's stage `lost` with the reason and a stage history row.
// Drafts link to a person, not a deal, so the deal is the person's open Opportunity with the latest activity. A refusal writes
// nothing; a throw rolls everything back. Build `client` with createPgTx (src/web-data.ts workspaceTx).
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import { isClearNo, STAGES } from "../revival/index.ts";
import { SUMMARY_MAX } from "../imports/conversation.ts";
import { createPgNextActionStore } from "../next-action/pg-store.ts";
import { actingAs, done as doneReminder, listReminders, ReminderRefused, scheduleReminder, type Reminder, type ScheduleReminderInput } from "../next-action/contracts.ts";
import { DEFAULT_TIME_ZONE, localDay } from "../next-action/reminders.ts";
import type { DealStage } from "../pipeline/board.ts";
import { applyStageChange, lockDeal, UUID, type DealRecord } from "../pipeline/pg-store.ts";
import {
  isOutcome,
  outcomeRefusal,
  parseOutcomeInput,
  parseRemindChoice,
  remindDueOn,
  remindRefusal,
  SENT_REMINDER_NOTE,
  SENT_REMINDER_REASON,
  type Outcome,
  type OutcomeFields,
  type OutcomeRefusal,
} from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const countOf = (r: unknown): number => Number((r as { rowCount?: number | null })?.rowCount ?? 0);

/** The Source_Item kind of a reply pasted on the Approval Desk. */
export const OUTCOME_REPLY_KIND = "outcome_reply";
/** The interaction summary of a clear no recorded without the person's words. */
export const CLEAR_NO_SUMMARY = "They said a clear no";

const oneLine = (s: string): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= SUMMARY_MAX ? t : `${t.slice(0, SUMMARY_MAX - 1)}…`;
};

export type OutcomeResult =
  | {
      ok: true;
      draftId: string;
      outcome: Outcome;
      /** The Outcome this one replaced ("sent"), or null. */
      replaced: Outcome | null;
      personId: string;
      /** The deal the Outcome touched or read, or null when the person has no open deal. */
      opportunityId: string | null;
      /** The deal's stage after the Outcome, or null without a deal. */
      stage: DealStage | null;
      /** sent: the local date the reminder is due (the Reminder's due_on, and the engine's next action's). */
      nextActionDueOn: string | null;
      /** sent: the Reminder scheduleReminder created (CR2-R19.2). */
      reminderId: string | null;
      /** replied and clear_no: the new interaction. */
      interactionId: string | null;
    }
  | { ok: false; code: OutcomeRefusal };

/** The reminder contract calls a "sent" Outcome makes (src/modules/next-action/contracts.ts). Tests pass their own. */
export interface SentReminders {
  schedule(input: ScheduleReminderInput, ctx: WorkspaceContext): Promise<Reminder>;
  list(filter: { personId?: string }, ctx: WorkspaceContext): Promise<Reminder[]>;
  done(id: string, ctx: WorkspaceContext): Promise<Reminder>;
}

/** The contract itself: the reminder service this process configured (src/web-data.ts, on the same transaction client). */
export const CONTRACT_REMINDERS: SentReminders = { schedule: scheduleReminder, list: listReminders, done: doneReminder };

export interface OutcomeOptions {
  /** System time, injectable for tests; the Clock adds the workspace offset. */
  system?: () => Date;
  /** The reminder calls; CONTRACT_REMINDERS by default. */
  reminders?: SentReminders;
}

/** Today in the workspace, as the reminders module counts it: the Clock (with clock_offset_days) in workspaces.timezone. */
export async function workspaceToday(client: TxClient, ctx: WorkspaceContext, system?: () => Date): Promise<string> {
  return withWorkspace(client, ctx.workspaceId, async (tx) => {
    const row = rowsOf(await tx.query("SELECT timezone FROM workspaces WHERE id = $1::uuid", [ctx.workspaceId]))[0];
    return localDay(now(ctx, system), row?.timezone == null ? DEFAULT_TIME_ZONE : String(row.timezone));
  });
}

/** The person's open deal with the latest activity, locked. Call inside withWorkspace. */
async function openDealOf(tx: TxClient, ws: string, personId: string): Promise<DealRecord | null> {
  const r = rowsOf(
    await tx.query(
      "SELECT id FROM opportunities WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND stage = ANY($3::text[]) " +
        "ORDER BY last_activity_at DESC NULLS LAST, created_at DESC, id DESC LIMIT 1",
      [ws, personId, [...STAGES]],
    ),
  )[0];
  return r ? lockDeal(tx, ws, String(r.id)) : null;
}

/** An inbound interaction at `at`; with `quote`, the words are kept as a Source_Item the Timeline quotes. Returns its id. */
async function inboundInteraction(tx: TxClient, ws: string, d: { personId: string; channel: string }, at: string, quote: string | null, summary: string, clearNo: boolean): Promise<string> {
  let item: string | null = null;
  if (quote !== null) {
    item = String(
      rowsOf(
        await tx.query(
          "INSERT INTO source_items (workspace_id, kind, occurred_at, author_label, text) VALUES ($1::uuid, $2, $3::timestamptz, $4, $5) RETURNING id",
          [ws, OUTCOME_REPLY_KIND, at, "Reply recorded on the Approval Desk", quote],
        ),
      )[0]?.id,
    );
  }
  const row = rowsOf(
    await tx.query(
      "INSERT INTO interactions (workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary, clear_no) " +
        "VALUES ($1::uuid, $2::uuid, $3::uuid, $4, 'inbound', $5::timestamptz, $6, $7) RETURNING id",
      [ws, d.personId, item, d.channel, at, summary, clearNo],
    ),
  )[0];
  return String(row?.id);
}

/**
 * CR1-R32.3: records what happened after a Draft was handed over. `input` holds the route's form fields: `note` (the pasted
 * reply for replied, otherwise optional), `value` (won: rupees as typed) and `reason` (lost). Refuses with a fixed
 * OUTCOME_REFUSALS code: a Draft that is not handed over, a second Outcome other than sent followed by replied, won or lost,
 * a missing reply, value or reason, or won or lost for a person with no open deal.
 */
export async function recordOutcome(
  client: TxClient,
  ctx: WorkspaceContext,
  draftId: string,
  outcome: Outcome,
  input: OutcomeFields,
  actor: string,
  opts: OutcomeOptions = {},
): Promise<OutcomeResult> {
  const refuse = (code: OutcomeRefusal): OutcomeResult => ({ ok: false, code });
  if (!isOutcome(outcome)) return refuse("bad_outcome");
  if (!UUID.test(draftId)) return refuse("not_found");
  const ws = ctx.workspaceId;
  return withWorkspace(client, ws, async (tx) => {
    const draft = rowsOf(
      await tx.query("SELECT id, person_id, channel, status, outcome FROM drafts WHERE workspace_id = $1::uuid AND id = $2::uuid FOR UPDATE", [ws, draftId]),
    )[0];
    if (!draft) return refuse("not_found");
    const current = isOutcome(draft.outcome) ? draft.outcome : null;
    const rule = outcomeRefusal(String(draft.status), current, outcome);
    if (rule) return refuse(rule);
    const parsed = parseOutcomeInput(outcome, input);
    if (!parsed.ok) return refuse(parsed.code);
    const { note, valueMinor, lostReason } = parsed.input;
    // CR2-R19.2: "I sent it" carries when to remind; checked before anything is written.
    let remindOn: string | null = null;
    if (outcome === "sent") {
      const choice = parseRemindChoice(input);
      if (!choice.ok) return refuse(choice.code);
      const due = remindDueOn(choice.choice, await workspaceToday(tx, ctx, opts.system));
      if (!due.ok) return refuse(due.code);
      remindOn = due.dueOn;
    }

    const personId = String(draft.person_id);
    const target = { personId, channel: String(draft.channel) };
    const at = now(ctx, opts.system);
    const atIso = at.toISOString();
    const deal = await openDealOf(tx, ws, personId);
    if ((outcome === "won" || outcome === "lost") && !deal) return refuse("no_open_deal");

    let stage: DealStage | null = deal?.stage ?? null;
    let nextActionDueOn: string | null = null;
    let reminderId: string | null = null;
    let interactionId: string | null = null;
    let clearNo: boolean | null = null;
    const reminders = opts.reminders ?? CONTRACT_REMINDERS;
    const by = actingAs(ctx, actor);

    if (outcome === "sent" && remindOn !== null) {
      // The user's Reminder first (CR2-R19.2), through the contract with the member as the actor. Its store joins this
      // transaction (the Web process builds both on one createPgTx client), so a later throw takes it back too. A refusal
      // (the person withdrew meanwhile) comes before any write here, so nothing is recorded.
      try {
        reminderId = (await reminders.schedule({ personId, dueOn: remindOn, kind: "follow_up", note: SENT_REMINDER_NOTE }, by)).id;
      } catch (e) {
        if (e instanceof ReminderRefused) return refuse(remindRefusal(e.code));
        throw e;
      }
    }

    // A later replied, won or lost answers the "sent" reminder, so that open next action is closed, and so is the Reminder
    // "I sent it" created (a snoozed one stays: it is hidden until its day, and the user may still want it).
    if (current === "sent") {
      await tx.query("UPDATE next_actions SET status = 'done' WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND status = 'open' AND reason = $3", [
        ws,
        personId,
        SENT_REMINDER_REASON,
      ]);
      for (const r of await reminders.list({ personId }, ctx)) {
        if (r.kind === "follow_up" && r.note === SENT_REMINDER_NOTE) await reminders.done(r.id, by);
      }
    }
    if (outcome === "sent" && remindOn !== null) {
      // The engine's next action stays as before (Today's suggestion), due on the same chosen day (docs/decisions.md, W2-B5).
      nextActionDueOn = remindOn;
      await createPgNextActionStore(tx).saveOpen(ws, { personId, kind: "follow_up", reason: SENT_REMINDER_REASON, dueOn: nextActionDueOn });
    } else if (outcome === "replied" && note !== null) {
      clearNo = isClearNo(note);
      interactionId = await inboundInteraction(tx, ws, target, atIso, note, oneLine(note), clearNo);
    } else if (outcome === "clear_no") {
      clearNo = true;
      interactionId = await inboundInteraction(tx, ws, target, atIso, note, note === null ? CLEAR_NO_SUMMARY : oneLine(note), true);
    } else if (deal && (outcome === "won" || outcome === "lost")) {
      await applyStageChange(tx, ws, deal.id, { from: deal.stage, to: outcome, at, actor, closedValueMinor: valueMinor, lostReason });
      stage = outcome;
    }

    // "I sent it" sets sent_confirmed_at once, never before the hand-over (a demo copy's clock may have moved back since).
    const r = await tx.query(
      "UPDATE drafts SET outcome = $3, outcome_at = $4::timestamptz, outcome_note = $5, " +
        "sent_confirmed_at = CASE WHEN $3 = 'sent' THEN coalesce(sent_confirmed_at, greatest($4::timestamptz, handed_over_at)) ELSE sent_confirmed_at END " +
        "WHERE workspace_id = $1::uuid AND id = $2::uuid AND status = 'handed_over'",
      [ws, draftId, outcome, atIso, note],
    );
    if (countOf(r) !== 1) throw new Error("the draft changed while its outcome was being written");

    // CR1-P3: one masked row for the whole Outcome. The reply, note and lost reason are the person's or the user's words and
    // never go in; recordAudit masks personal keys as a second guard.
    await recordAudit(
      tx,
      ctx,
      {
        actor,
        action: "draft.outcome",
        entity: "draft",
        entityId: draftId,
        before: { outcome: current },
        after: {
          outcome,
          person: personId,
          opportunity: deal?.id ?? null,
          stage,
          closedValueMinor: outcome === "won" ? valueMinor : null,
          nextActionDueOn,
          reminder: reminderId,
          interaction: interactionId,
          clearNo,
          hasNote: note !== null,
          sentConfirmed: outcome === "sent" || current === "sent",
        },
      },
      opts.system,
    );
    return { ok: true, draftId, outcome, replaced: current, personId, opportunityId: deal?.id ?? null, stage, nextActionDueOn, reminderId, interactionId };
  });
}

/**
 * CR2-R9.1, CR2-R19.2: "I sent it" on a handed-over draft, with when to remind (`remind`: "1", "3" or "7", or "date" with
 * `remindOn`). The same write as the "sent" Outcome: sent_confirmed_at, the Reminder (scheduleReminder), the engine's next
 * action and one audit row in one transaction. Refused (writing nothing) for a draft that is not handed over or already has an
 * Outcome, and for a reminder day the reminders module refuses.
 */
export function confirmSent(
  client: TxClient,
  ctx: WorkspaceContext,
  draftId: string,
  actor: string,
  when: Pick<OutcomeFields, "remind" | "remindOn"> = {},
  opts: OutcomeOptions = {},
): Promise<OutcomeResult> {
  return recordOutcome(client, ctx, draftId, "sent", { remind: when.remind, remindOn: when.remindOn }, actor, opts);
}

export interface DraftOutcomeState {
  draftId: string;
  outcome: Outcome | null;
  outcomeAt: string | null;
  /** CR2-P7: when the user chose "I sent it", or null. Only this marks the draft as sent. */
  sentConfirmedAt?: string | null;
  /** The person's open deal with the latest activity, for the "Won deal (₹…)" prefill, or null. */
  deal: { opportunityId: string; stage: DealStage; valueMinor: number | null } | null;
  /**
   * CR2-R19.2: the day of the Reminder "I sent it" created for this draft (YYYY-MM-DD), or null: the person's reminder with
   * SENT_REMINDER_NOTE made nearest the draft's sent_confirmed_at. Null before W2-B5 and when none is found.
   */
  reminderDueOn?: string | null;
}

/** For the Approval Desk's outcome strip: each Draft's recorded Outcome and the deal an Outcome would touch. */
export async function loadOutcomeStates(client: TxClient, workspaceId: string, draftIds: readonly string[]): Promise<Map<string, DraftOutcomeState>> {
  const out = new Map<string, DraftOutcomeState>();
  const ids = draftIds.filter((id) => UUID.test(id));
  if (ids.length === 0) return out;
  await withWorkspace(client, workspaceId, async (tx) => {
    const rows = rowsOf(
      await tx.query(
        "SELECT d.id, d.outcome, d.outcome_at, d.sent_confirmed_at, o.id AS opportunity_id, o.stage, o.value_minor, rm.due_on AS reminder_due_on FROM drafts d " +
          "LEFT JOIN LATERAL (SELECT id, stage, value_minor FROM opportunities WHERE workspace_id = d.workspace_id AND person_id = d.person_id AND stage = ANY($3::text[]) " +
          "ORDER BY last_activity_at DESC NULLS LAST, created_at DESC, id DESC LIMIT 1) o ON true " +
          "LEFT JOIN LATERAL (SELECT to_char(r.due_on, 'YYYY-MM-DD') AS due_on FROM reminders r WHERE r.workspace_id = d.workspace_id AND r.person_id = d.person_id " +
          "AND r.note = $4 AND d.sent_confirmed_at IS NOT NULL ORDER BY abs(extract(epoch FROM r.created_at - d.sent_confirmed_at)), r.id LIMIT 1) rm ON true " +
          "WHERE d.workspace_id = $1::uuid AND d.id = ANY($2::uuid[])",
        [workspaceId, ids, [...STAGES], SENT_REMINDER_NOTE],
      ),
    );
    for (const r of rows) {
      out.set(String(r.id), {
        draftId: String(r.id),
        outcome: isOutcome(r.outcome) ? r.outcome : null,
        outcomeAt: r.outcome_at == null ? null : r.outcome_at instanceof Date ? r.outcome_at.toISOString() : String(r.outcome_at),
        sentConfirmedAt: r.sent_confirmed_at == null ? null : r.sent_confirmed_at instanceof Date ? r.sent_confirmed_at.toISOString() : String(r.sent_confirmed_at),
        deal: r.opportunity_id == null ? null : { opportunityId: String(r.opportunity_id), stage: r.stage as DealStage, valueMinor: r.value_minor == null ? null : Number(r.value_minor) },
        reminderDueOn: r.reminder_due_on == null ? null : String(r.reminder_due_on),
      });
    }
  });
  return out;
}
