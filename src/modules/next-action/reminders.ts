// User Reminders (CR-02 W1-D1; CR2-R11.1, CR2-R11.2, CR2-P13; design "Reminders"). Any number per person, next to the engine's
// single next action (next_actions, index.ts and step.ts), which this file does not touch.
// The rules are pure: what a valid reminder is, which open reminders show on a day (due_on, then snoozed_until), their order
// (overdue first, then by day) and what each change writes to the audit log (the note only as "has a note" and its length).
// "Today" is the calendar day in the workspace's time zone at the Clock's time, so a demo copy's clock_offset_days applies.
// createReminderService runs the rules over a ReminderStore: reminders-pg-store.ts in the App, the in-memory store in tests.
// The contract functions in contracts.ts reach the service through configureReminders, and the actor through actingAs.
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import type { AuditEntry } from "../../platform/audit/index.ts";
// The types and kinds live in the contract. contracts.ts imports this file back; neither reads the other at load time.
import { REMINDER_KINDS, type Reminder, type ReminderKind, type ScheduleReminderInput } from "./contracts.ts";

/** Longest note, in characters (the 0037 CHECK). */
export const NOTE_MAX = 500;
/** Furthest a reminder or a snooze may be set, in days from today. */
export const MAX_DAYS_AHEAD = 731;
/** The workspace time zone when none is stored or it is not a zone this runtime knows (workspaces.timezone default). */
export const DEFAULT_TIME_ZONE = "Asia/Kolkata";
/** Most open reminders one list returns. */
export const LIST_LIMIT = 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export const REMINDER_REFUSALS = [
  "bad_person",
  "person_inactive",
  "bad_date",
  "date_past",
  "date_too_far",
  "bad_kind",
  "note_too_long",
  "bad_assignee",
  "not_found",
  "already_done",
  "snooze_not_future",
] as const;
export type ReminderRefusal = (typeof REMINDER_REFUSALS)[number];

/** Fixed words for each refusal, for the `?error=` codes of the reminder routes. No personal data. */
export const REMINDER_REFUSAL_WORDS: Record<ReminderRefusal, string> = {
  bad_person: "That person is not in this workspace.",
  person_inactive: "This person withdrew or was erased, so no reminder can be set for them.",
  bad_date: "Choose a date.",
  date_past: "Choose today or a later date.",
  date_too_far: "Choose a date within the next two years.",
  bad_kind: "Choose follow-up, call, meeting or other.",
  note_too_long: `Keep the note to ${NOTE_MAX} characters or fewer.`,
  bad_assignee: "That team member is not in this workspace.",
  not_found: "That reminder was not found.",
  already_done: "That reminder is already done.",
  snooze_not_future: "Snooze to a later day than today.",
};

/** A reminder change the rules refused. `code` is one of REMINDER_REFUSALS; the message never holds personal data. */
export class ReminderRefused extends Error {
  readonly code: ReminderRefusal;
  constructor(code: ReminderRefusal) {
    super(REMINDER_REFUSAL_WORDS[code]);
    this.name = "ReminderRefused";
    this.code = code;
  }
}

// ─── Calendar days ───

/** True for a real calendar day written YYYY-MM-DD. */
export function isCalendarDay(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = DAY.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1970 && t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** The day `n` days after a YYYY-MM-DD day. */
export function addDays(day: string, n: number): string {
  const m = DAY.exec(day);
  if (!m) throw new RangeError("not a calendar day");
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + n * DAY_MS).toISOString().slice(0, 10);
}

function knownZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The calendar day (YYYY-MM-DD) of an instant in a time zone; an unknown zone reads as DEFAULT_TIME_ZONE. */
export function localDay(at: Date, timeZone: string): string {
  const zone = timeZone && knownZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Today in the workspace: the Clock (with clock_offset_days) read in the workspace's time zone. */
export function reminderToday(ctx: Pick<WorkspaceContext, "clockOffsetDays">, timeZone: string, system?: () => Date): string {
  return localDay(now(ctx, system), timeZone);
}

// ─── The rules ───

export interface NewReminder {
  personId: string;
  dueOn: string;
  note: string | null;
  kind: ReminderKind;
  assigneeId: string | null;
}

function checkDay(day: unknown, today: string): string {
  if (!isCalendarDay(day)) throw new ReminderRefused("bad_date");
  if (day < today) throw new ReminderRefused("date_past");
  if (day > addDays(today, MAX_DAYS_AHEAD)) throw new ReminderRefused("date_too_far");
  return day;
}

/** Validates and normalises a new reminder against today (the note is trimmed; an empty note is no note). Throws ReminderRefused. */
export function checkNewReminder(input: ScheduleReminderInput, today: string): NewReminder {
  if (typeof input.personId !== "string" || !UUID.test(input.personId)) throw new ReminderRefused("bad_person");
  if (!(REMINDER_KINDS as readonly unknown[]).includes(input.kind)) throw new ReminderRefused("bad_kind");
  const dueOn = checkDay(input.dueOn, today);
  let note: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== "string") throw new ReminderRefused("note_too_long");
    const t = input.note.trim();
    if ([...t].length > NOTE_MAX) throw new ReminderRefused("note_too_long");
    note = t === "" ? null : t;
  }
  let assigneeId: string | null = null;
  if (input.assigneeId !== undefined && input.assigneeId !== null && input.assigneeId !== "") {
    if (typeof input.assigneeId !== "string" || !UUID.test(input.assigneeId)) throw new ReminderRefused("bad_assignee");
    assigneeId = input.assigneeId.toLowerCase();
  }
  return { personId: input.personId.toLowerCase(), dueOn, note, kind: input.kind, assigneeId };
}

/** Hidden by a snooze on this day: snoozed_until is a later day. A snoozed reminder shows again on its snooze day. */
export function isSnoozed(r: Pick<Reminder, "snoozedUntil">, today: string): boolean {
  return r.snoozedUntil !== null && r.snoozedUntil > today;
}

/** Due on this day: open, due today or earlier, and not snoozed past today. */
export function isDue(r: Pick<Reminder, "dueOn" | "snoozedUntil" | "doneAt">, today: string): boolean {
  return r.doneAt === null && r.dueOn <= today && !isSnoozed(r, today);
}

/** Due before today. */
export function isOverdue(r: Pick<Reminder, "dueOn" | "doneAt">, today: string): boolean {
  return r.doneAt === null && r.dueOn < today;
}

/** Overdue first, then by due day; ties by creation, then id, so the order is total. */
export function compareReminders(a: Reminder, b: Reminder): number {
  if (a.dueOn !== b.dueOn) return a.dueOn < b.dueOn ? -1 : 1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface ReminderFilter {
  personId?: string;
  /** YYYY-MM-DD, inclusive. */
  dueBefore?: string;
}

/** Checks a list filter. Throws ReminderRefused. */
export function checkFilter(filter: ReminderFilter): { personId: string | null; dueBefore: string | null } {
  const personId = filter.personId === undefined ? null : filter.personId;
  if (personId !== null && (typeof personId !== "string" || !UUID.test(personId))) throw new ReminderRefused("bad_person");
  const dueBefore = filter.dueBefore === undefined ? null : filter.dueBefore;
  if (dueBefore !== null && !isCalendarDay(dueBefore)) throw new ReminderRefused("bad_date");
  return { personId: personId?.toLowerCase() ?? null, dueBefore };
}

/** The list rule: open, not hidden by a snooze today, of the person and due by `dueBefore` when given; overdue first. */
export function visibleReminders(rows: readonly Reminder[], today: string, filter: ReminderFilter = {}): Reminder[] {
  const f = checkFilter(filter);
  return rows
    .filter((r) => r.doneAt === null && !isSnoozed(r, today))
    .filter((r) => f.personId === null || r.personId.toLowerCase() === f.personId)
    .filter((r) => f.dueBefore === null || r.dueOn <= f.dueBefore)
    .sort(compareReminders)
    .slice(0, LIST_LIMIT);
}

/** What a change to an existing reminder does: a patch, nothing (already in that state), or a refusal. */
export type ReminderDecision =
  | { patch: { snoozedUntil?: string; doneAt?: string }; action: "reminder.snooze" | "reminder.done" }
  | { unchanged: true }
  | { refuse: ReminderRefusal };

/** Snooze rule: an open reminder, to a day after today and within MAX_DAYS_AHEAD. */
export function decideSnooze(r: Reminder, until: unknown, today: string): ReminderDecision {
  if (r.doneAt !== null) return { refuse: "already_done" };
  if (!isCalendarDay(until)) return { refuse: "bad_date" };
  if (until <= today) return { refuse: "snooze_not_future" };
  if (until > addDays(today, MAX_DAYS_AHEAD)) return { refuse: "date_too_far" };
  if (r.snoozedUntil === until) return { unchanged: true };
  return { patch: { snoozedUntil: until }, action: "reminder.snooze" };
}

/** Done rule: marks an open reminder done at the Clock's time; a done reminder stays as it is (no second audit row). */
export function decideDone(r: Reminder, at: Date): ReminderDecision {
  if (r.doneAt !== null) return { unchanged: true };
  return { patch: { doneAt: at.toISOString() }, action: "reminder.done" };
}

/** The audit view of a reminder: ids, days, kind and state; the note only as whether there is one and its length (CR1-R3.3). */
export function auditView(r: Reminder): Record<string, unknown> {
  return {
    person_id: r.personId,
    due_on: r.dueOn,
    kind: r.kind,
    assignee_id: r.assigneeId,
    snoozed_until: r.snoozedUntil,
    done: r.doneAt !== null,
    has_note: r.note !== null,
    characters: r.note === null ? 0 : [...r.note].length,
  };
}

/** The audit row for a change: one per schedule, snooze or done. */
export function reminderAudit(actor: string, action: "reminder.schedule" | "reminder.snooze" | "reminder.done", before: Reminder | null, after: Reminder): AuditEntry {
  return { actor, action, entity: "reminder", entityId: after.id, ...(before ? { before: auditView(before) } : {}), after: auditView(after) };
}

// ─── The store and the service ───

/** Who makes a change, and in which workspace context (the audit row's actor and time). */
export interface ReminderBy {
  actor: string;
  ctx: WorkspaceContext;
}

export interface ReminderStore {
  /** The workspace's time zone (workspaces.timezone). */
  timeZone(workspaceId: string): Promise<string>;
  /**
   * In one transaction: checks the person (in the workspace and active) and the assignee (a current member), inserts the row
   * with created_at = `createdAt` and writes reminderAudit for it. Returns the refusal instead when a check fails.
   */
  insert(workspaceId: string, row: NewReminder, createdAt: string, by: ReminderBy): Promise<Reminder | ReminderRefusal>;
  /** Open reminders not hidden by a snooze on `today`, filtered as given, overdue first, at most LIST_LIMIT. */
  listOpen(workspaceId: string, q: { personId: string | null; dueBefore: string | null; today: string }): Promise<Reminder[]>;
  /**
   * In one transaction: locks the reminder, asks `decide`, applies its patch and writes reminderAudit. Returns the reminder
   * (unchanged when `decide` says so), or "not_found", or the decision's refusal.
   */
  change(workspaceId: string, id: string, decide: (current: Reminder) => ReminderDecision, by: ReminderBy): Promise<Reminder | ReminderRefusal>;
}

export interface ReminderService {
  schedule(input: ScheduleReminderInput, ctx: WorkspaceContext): Promise<Reminder>;
  list(filter: ReminderFilter, ctx: WorkspaceContext): Promise<Reminder[]>;
  snooze(id: string, until: string, ctx: WorkspaceContext): Promise<Reminder>;
  done(id: string, ctx: WorkspaceContext): Promise<Reminder>;
}

const actors = new WeakMap<object, string>();
/** The actor recorded when a context carries none (actingAs was not used). */
export const SYSTEM_ACTOR = "system:reminders";

/**
 * A copy of `ctx` that carries who acts (a member id, or a system name), for the contract calls whose signature takes only a
 * WorkspaceContext. The actor is kept beside the object, not on it, so the context's shape does not change.
 */
export function actingAs<C extends WorkspaceContext>(ctx: C, actor: string): C {
  const copy = { ...ctx };
  if (typeof actor === "string" && actor.length >= 1 && actor.length <= 200) actors.set(copy, actor);
  return copy;
}

/** The actor actingAs attached to this context, or SYSTEM_ACTOR. */
export function actorOf(ctx: WorkspaceContext): string {
  return actors.get(ctx) ?? SYSTEM_ACTOR;
}

const orThrow = (r: Reminder | ReminderRefusal): Reminder => {
  if (typeof r === "string") throw new ReminderRefused(r);
  return r;
};

export function createReminderService(deps: { store: ReminderStore; system?: () => Date }): ReminderService {
  const { store } = deps;
  const today = async (ctx: WorkspaceContext) => reminderToday(ctx, await store.timeZone(ctx.workspaceId), deps.system);
  const by = (ctx: WorkspaceContext): ReminderBy => ({ actor: actorOf(ctx), ctx });
  const checkId = (id: unknown): string => {
    if (typeof id !== "string" || !UUID.test(id)) throw new ReminderRefused("not_found");
    return id.toLowerCase();
  };
  return {
    async schedule(input, ctx) {
      const row = checkNewReminder(input, await today(ctx));
      return orThrow(await store.insert(ctx.workspaceId, row, now(ctx, deps.system).toISOString(), by(ctx)));
    },
    async list(filter, ctx) {
      const f = checkFilter(filter ?? {});
      const day = await today(ctx);
      const rows = await store.listOpen(ctx.workspaceId, { ...f, today: day });
      return visibleReminders(rows, day, { ...(f.personId ? { personId: f.personId } : {}), ...(f.dueBefore ? { dueBefore: f.dueBefore } : {}) });
    },
    async snooze(id, until, ctx) {
      const rid = checkId(id);
      const day = await today(ctx);
      return orThrow(await store.change(ctx.workspaceId, rid, (r) => decideSnooze(r, until, day), by(ctx)));
    },
    async done(id, ctx) {
      const rid = checkId(id);
      const at = now(ctx, deps.system);
      return orThrow(await store.change(ctx.workspaceId, rid, (r) => decideDone(r, at), by(ctx)));
    },
  };
}

// ─── The contract's binding ───

/** Thrown by the contract functions before configureReminders has run in this process. */
export class RemindersNotConfigured extends Error {
  constructor() {
    super("reminders are not configured in this process: call configureReminders first (src/modules/next-action/reminders.ts)");
    this.name = "RemindersNotConfigured";
  }
}

type ServiceFactory = () => ReminderService | Promise<ReminderService>;
let factory: ServiceFactory | null = null;

/** Sets the service the contract functions use (the Web process: a Postgres store on workspaceClient()). Null clears it. */
export function configureReminders(f: ServiceFactory | null): void {
  factory = f;
}

/** The configured service, for contracts.ts. */
export async function reminderService(): Promise<ReminderService> {
  if (!factory) throw new RemindersNotConfigured();
  return factory();
}

// ─── In-memory store (tests) ───

export interface PersonState {
  status: "active" | "withdrawn" | "erased";
}

/** The same rules as the Postgres store, in memory. `people` and `members` are per workspace; audit rows are kept in order. */
export function createInMemoryReminderStore(opts: {
  people: Map<string, Map<string, PersonState>>;
  members?: Map<string, Set<string>>;
  timeZone?: string;
  newId?: () => string;
}): ReminderStore & { audit: { workspaceId: string; entry: AuditEntry }[]; rows: (ws: string) => Reminder[] } {
  const data = new Map<string, Map<string, Reminder>>();
  const audit: { workspaceId: string; entry: AuditEntry }[] = [];
  let n = 0;
  const newId = opts.newId ?? (() => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`);
  const table = (ws: string) => {
    let t = data.get(ws);
    if (!t) data.set(ws, (t = new Map()));
    return t;
  };
  return {
    audit,
    rows: (ws) => [...table(ws).values()].map((r) => ({ ...r })),
    timeZone: async () => opts.timeZone ?? DEFAULT_TIME_ZONE,
    async insert(ws, row, createdAt, by) {
      const p = opts.people.get(ws)?.get(row.personId);
      if (!p) return "bad_person";
      if (p.status !== "active") return "person_inactive";
      if (row.assigneeId !== null && !opts.members?.get(ws)?.has(row.assigneeId)) return "bad_assignee";
      const r: Reminder = { id: newId(), ...row, snoozedUntil: null, doneAt: null, createdAt };
      table(ws).set(r.id, r);
      audit.push({ workspaceId: ws, entry: reminderAudit(by.actor, "reminder.schedule", null, r) });
      return { ...r };
    },
    async listOpen(ws, q) {
      return visibleReminders([...table(ws).values()], q.today, { ...(q.personId ? { personId: q.personId } : {}), ...(q.dueBefore ? { dueBefore: q.dueBefore } : {}) }).map((r) => ({ ...r }));
    },
    async change(ws, id, decide, by) {
      const cur = table(ws).get(id);
      if (!cur) return "not_found";
      const d = decide({ ...cur });
      if ("refuse" in d) return d.refuse;
      if ("unchanged" in d) return { ...cur };
      const next: Reminder = { ...cur, ...d.patch };
      table(ws).set(id, next);
      audit.push({ workspaceId: ws, entry: reminderAudit(by.actor, d.action, cur, next) });
      return { ...next };
    },
  };
}
