// The opt-in morning brief (CR-02 W2-D4; CR2-R21.3, CR2-R21.4, CR2-P12; decision D3 = A). The owner turns it on with an HTTPS
// webhook, a format (Slack, Discord or Zapier) and a local time; each morning one message goes to that webhook with counts
// (reminders due, of them overdue, drafts waiting) and first names only. It never names a phone, an email, a note or a deal.
//
// Scheduling: the Scheduler ticks MORNING_BRIEF_CHECK_QUEUE every 15 minutes for every workspace (one job per UTC quarter
// hour). The check reads the workspace's setting; when the brief is on and the workspace's local time (the Clock with
// clock_offset_days, in workspaces.timezone) is in the hour that starts at the chosen time, it enqueues one
// MORNING_BRIEF_SEND_QUEUE job keyed by the local day, so the brief goes at most once a day whatever the number of checks.
// The send job reads the setting again, builds the message, opens the sealed URL and delivers it through webhook.ts. A failed
// delivery is logged (host and outcome only) and the job still finishes, so the job queue's own retries never add attempts
// beyond webhook.ts's 3. The send job is staged (CR-02 W3-L1, CR2-R36.1): the setting and the counts are read in one short
// transaction, and the delivery (up to about 18 seconds with its retries) runs with no transaction open. The delivery's
// outcome is kept on the job row, so a retry of the job (for example when its outcome could not be recorded) posts nothing again.
//
// The URL is a secret: it is sealed with AES-256-GCM under a key derived (HKDF-SHA-256) from CONSENT_MASTER_KEY and the
// workspace id, with the workspace id as additional data, so a box copied onto another workspace's row does not open. The
// host is kept beside it in clear, for the settings page ("Posting to hooks.slack.com") and the logs.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import type { Schedule } from "../../scheduler.ts";
import { enqueue, staged, type Handler, type JobHandler, type StagedHandler } from "../../platform/jobs/index.ts";
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import type { TxClient } from "../../platform/tenancy/index.ts";
import { DEFAULT_TIME_ZONE, localDay } from "../next-action/reminders.ts";
import { firstName } from "../next-action/calendar.ts";
import { deliverWebhook, type DeliveryDeps, type DeliveryLogEntry, type DeliveryResult } from "./webhook.ts";

export const MORNING_BRIEF_CHECK_QUEUE = "morning_brief_check";
export const MORNING_BRIEF_SEND_QUEUE = "morning_brief_send";
export const BRIEF_FORMATS = ["slack", "discord", "zapier"] as const;
export type BriefFormat = (typeof BRIEF_FORMATS)[number];
export const BRIEF_FORMAT_LABELS: Record<BriefFormat, string> = { slack: "Slack", discord: "Discord", zapier: "Zapier" };
/** Minutes between checks; the brief goes within this long after the chosen time. */
export const BRIEF_CHECK_MINUTES = 15;
/** How long after the chosen time a check may still send it (a Worker that was down longer skips that day). */
export const BRIEF_WINDOW_MINUTES = 60;
/** Most first names in one brief; the rest are counted. */
export const BRIEF_NAME_LIMIT = 10;
export const DEFAULT_BRIEF_TIME = "08:30";

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const p2 = (n: number): string => String(n).padStart(2, "0");

export function isBriefFormat(v: unknown): v is BriefFormat {
  return typeof v === "string" && (BRIEF_FORMATS as readonly string[]).includes(v);
}

/** True for a 24-hour time written HH:MM. */
export function isBriefTime(v: unknown): v is string {
  return typeof v === "string" && TIME.test(v);
}

const minutesOf = (hhmm: string): number => {
  const m = TIME.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : Number.NaN;
};

/** The calendar day and the minute of the day of an instant in a time zone (an unknown zone reads as Asia/Kolkata). */
export function localClock(at: Date, timeZone: string): { day: string; minutes: number } {
  let zone = timeZone || DEFAULT_TIME_ZONE;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  } catch {
    zone = DEFAULT_TIME_ZONE;
    parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  }
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? "0");
  return { day: localDay(at, zone), minutes: (get("hour") % 24) * 60 + get("minute") };
}

/** Whether a check at this local minute should send: from the chosen time to BRIEF_WINDOW_MINUTES after it (not past midnight). */
export function briefDue(localMinutes: number, chosen: string): boolean {
  const start = minutesOf(chosen);
  if (Number.isNaN(start)) return false;
  return localMinutes >= start && localMinutes < Math.min(start + BRIEF_WINDOW_MINUTES, 24 * 60);
}

/** One check per UTC quarter hour, for example `slot:2026-12-04T03:00`. */
export const morningBriefCheck: Schedule = {
  queue: MORNING_BRIEF_CHECK_QUEUE,
  keyFor: (at) =>
    `slot:${at.getUTCFullYear()}-${p2(at.getUTCMonth() + 1)}-${p2(at.getUTCDate())}T${p2(at.getUTCHours())}:${p2(Math.floor(at.getUTCMinutes() / BRIEF_CHECK_MINUTES) * BRIEF_CHECK_MINUTES)}`,
};

// ─── The sealed URL ───

const BOX_VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const B64URL = /^[A-Za-z0-9_-]+$/;

export class BriefSecretError extends Error {
  constructor() {
    super("the morning brief webhook could not be opened: wrong key or changed data");
    this.name = "BriefSecretError";
  }
}

function boxKey(masterKey: string, workspaceId: string): Buffer {
  if (!masterKey) throw new Error("consent master key is empty");
  return Buffer.from(hkdfSync("sha256", masterKey, workspaceId, "ap-morning-brief-webhook:v1", 32));
}

const aad = (workspaceId: string): Buffer => Buffer.from(`ap-morning-brief:${BOX_VERSION}:${workspaceId}`, "utf8");

/** `v1.<iv>.<tag>.<ciphertext>`, base64url parts; a fresh IV each time. */
export function sealWebhookUrl(masterKey: string, workspaceId: string, url: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", boxKey(masterKey, workspaceId), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad(workspaceId));
  const ct = Buffer.concat([cipher.update(url, "utf8"), cipher.final()]);
  return [BOX_VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

/** Opens a box made by sealWebhookUrl for the same workspace. Any change to the box, key or workspace throws BriefSecretError. */
export function openWebhookUrl(masterKey: string, workspaceId: string, box: string): string {
  const parts = String(box).split(".");
  if (parts.length !== 4 || parts[0] !== BOX_VERSION || !parts.slice(1).every((p) => B64URL.test(p))) throw new BriefSecretError();
  const [iv, tag, ct] = parts.slice(1).map((p) => Buffer.from(p, "base64url")) as [Buffer, Buffer, Buffer];
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new BriefSecretError();
  try {
    const d = createDecipheriv("aes-256-gcm", boxKey(masterKey, workspaceId), iv, { authTagLength: TAG_BYTES });
    d.setAAD(aad(workspaceId));
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
  } catch {
    throw new BriefSecretError();
  }
}

// ─── The message ───

export interface BriefCounts {
  /** YYYY-MM-DD, the workspace's local day. */
  day: string;
  /** Open reminders due today or earlier (not snoozed past today). */
  remindersDue: number;
  /** Of those, due before today. */
  overdue: number;
  draftsWaiting: number;
  /** Display names of the people with a reminder due, in due order; reduced to first names here. */
  names: readonly string[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = (ymd: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? ""} ${m[1]}` : ymd;
};
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** First names only, each once, at most BRIEF_NAME_LIMIT; a display name that is not a plain name is left out. */
export function briefNames(names: readonly string[]): { shown: string[]; more: number } {
  const seen = new Set<string>();
  for (const n of names) {
    const f = firstName(n);
    if (f) seen.add(f);
  }
  const all = [...seen];
  return { shown: all.slice(0, BRIEF_NAME_LIMIT), more: Math.max(0, all.length - BRIEF_NAME_LIMIT) };
}

const list = (items: readonly string[]): string =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** The plain text of the brief: counts, then first names. No exclamation marks, no personal data beyond first names. */
export function briefText(c: BriefCounts): string {
  const parts = [`Morning brief for ${dayWords(c.day)}.`];
  if (c.remindersDue === 0) parts.push("No reminders are due today.");
  else {
    const due = `${count(c.remindersDue, "reminder is", "reminders are")} due`;
    parts.push(c.overdue > 0 ? `${due}, ${c.overdue} of them overdue.` : `${due} today.`);
  }
  parts.push(c.draftsWaiting > 0 ? `${count(c.draftsWaiting, "draft is", "drafts are")} waiting for your approval.` : "No drafts are waiting for your approval.");
  const { shown, more } = briefNames(c.names);
  if (shown.length > 0) parts.push(`Reminders for ${list(more > 0 ? [...shown, `${more} more`] : shown)}.`);
  parts.push("Open ActionPotential to work through them. Nothing was sent to your contacts.");
  return parts.join(" ");
}

const slackEscape = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The request body for the format: Slack `{ text }`, Discord `{ content }` (no mentions), Zapier plain JSON with the counts. */
export function briefBody(format: BriefFormat, c: BriefCounts): string {
  const text = briefText(c);
  switch (format) {
    case "slack":
      return JSON.stringify({ text: slackEscape(text) });
    case "discord":
      return JSON.stringify({ content: text.slice(0, 2000), allowed_mentions: { parse: [] } });
    case "zapier": {
      const { shown, more } = briefNames(c.names);
      return JSON.stringify({ date: c.day, reminders_due: c.remindersDue, overdue: c.overdue, drafts_waiting: c.draftsWaiting, first_names: shown, more_names: more, text });
    }
  }
}

// ─── The setting ───

export interface BriefSetting {
  enabled: boolean;
  format: BriefFormat | null;
  /** HH:MM in the workspace's time zone. */
  localTime: string | null;
  /** The sealed URL (sealWebhookUrl), or null when none is saved. */
  urlBox: string | null;
  /** The URL's host, kept in clear for the page and the logs. */
  host: string | null;
}

export const NO_BRIEF: BriefSetting = { enabled: false, format: null, localTime: null, urlBox: null, host: null };

/** The audit view of a setting: on or off, format, time and host. Never the URL or its box. */
export function briefAuditView(s: BriefSetting): Record<string, unknown> {
  return { enabled: s.enabled, format: s.format, local_time: s.localTime, host: s.host, webhook_set: s.urlBox !== null };
}

// ─── The jobs ───

/** Reads and writes of the jobs, on the job's own workspace transaction. */
export interface BriefJobStore {
  /** The setting, the time zone and the clock offset, or null when the workspace row is not visible. */
  setting(workspaceId: string): Promise<(BriefSetting & { timeZone: string; clockOffsetDays: number }) | null>;
  /** Enqueues the day's send job; false when it was already enqueued. */
  enqueueSend(workspaceId: string, day: string): Promise<boolean>;
  /** The counts and the display names for the day (open reminders of active people, drafts waiting). */
  counts(workspaceId: string, day: string): Promise<Omit<BriefCounts, "day">>;
}

export interface BriefJobDeps {
  masterKey: string;
  storeFor: (tx: TxClient) => BriefJobStore;
  /** Structured log sink: event name and fields (host, outcome, attempt, workspace id). Never the URL. */
  log?: (level: "info" | "warn", msg: string, fields: Record<string, unknown>) => void;
  delivery?: Omit<DeliveryDeps, "onAttempt">;
  deliver?: (url: string, body: string, deps: DeliveryDeps) => Promise<DeliveryResult>;
  system?: () => Date;
}

/** MORNING_BRIEF_CHECK_QUEUE: enqueue today's brief when it is on and the local time is in its hour. */
export function morningBriefCheckHandler(deps: BriefJobDeps): Handler {
  return async (job, tx) => {
    const store = deps.storeFor(tx);
    const s = await store.setting(job.workspaceId);
    if (!s || !s.enabled || s.urlBox === null || s.format === null || !isBriefTime(s.localTime)) return;
    const ctx: WorkspaceContext = { workspaceId: job.workspaceId, clockOffsetDays: s.clockOffsetDays };
    const clock = localClock(now(ctx, deps.system), s.timeZone);
    if (!briefDue(clock.minutes, s.localTime)) return;
    await store.enqueueSend(job.workspaceId, clock.day);
  };
}

/** MORNING_BRIEF_SEND_QUEUE: build and post the day's brief. A failed delivery is logged and the job still finishes. */
export function morningBriefSendHandler(deps: BriefJobDeps): StagedHandler {
  const deliver = deps.deliver ?? deliverWebhook;
  return staged(async (job, scope) => {
    const read = await scope.tx(async (tx) => {
      const store = deps.storeFor(tx);
      const s = await store.setting(job.workspaceId);
      if (!s || !s.enabled || s.urlBox === null || s.format === null) return null;
      const ctx: WorkspaceContext = { workspaceId: job.workspaceId, clockOffsetDays: s.clockOffsetDays };
      const day = typeof job.payload.day === "string" ? job.payload.day : localClock(now(ctx, deps.system), s.timeZone).day;
      return { host: s.host, urlBox: s.urlBox, format: s.format, day, counts: await store.counts(job.workspaceId, day) };
    });
    if (!read) return;
    let url: string;
    try {
      url = openWebhookUrl(deps.masterKey, job.workspaceId, read.urlBox);
    } catch {
      deps.log?.("warn", "morning brief not sent", { workspace_id: job.workspaceId, host: read.host, outcome: "sealed_url_unreadable" });
      return;
    }
    // No transaction is open here. The result (never the URL) is kept on the job row until the job is done.
    const result = await scope.step("deliver", () =>
      deliver(url, briefBody(read.format, { day: read.day, ...read.counts }), {
        ...deps.delivery,
        onAttempt: (e: DeliveryLogEntry) => deps.log?.("warn", "morning brief attempt failed", { workspace_id: job.workspaceId, ...e }),
      }),
    );
    deps.log?.(result.ok ? "info" : "warn", result.ok ? "morning brief delivered" : "morning brief not delivered", {
      workspace_id: job.workspaceId,
      host: read.host,
      attempts: result.attempts,
      outcome: result.ok ? "delivered" : result.outcome,
    });
  });
}

/** Both handlers by queue, for the Worker's composition (src/composition.ts). */
export function morningBriefHandlers(deps: BriefJobDeps): Record<string, JobHandler> {
  return { [MORNING_BRIEF_CHECK_QUEUE]: morningBriefCheckHandler(deps), [MORNING_BRIEF_SEND_QUEUE]: morningBriefSendHandler(deps) };
}

/** The send job for a day: one per workspace per local day (the idempotency key). Run inside the job's workspace transaction. */
export async function enqueueBriefSend(tx: TxClient, workspaceId: string, day: string): Promise<boolean> {
  return enqueue(tx, { workspaceId, queue: MORNING_BRIEF_SEND_QUEUE, payload: { day } }, `brief:${day}`);
}
