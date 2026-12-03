// The morning brief settings (CR-02 W2-D4; CR2-R21.3, CR2-R21.4; decision D3 = A): the view for the /admin section
// (components/today/morning-brief-settings.tsx, mounted by ZJ) and the logic of POST /api/reminders/brief. Pure: no I/O.
// The owner turns the brief on or off, gives an HTTPS webhook, a format (Slack, Discord or Zapier) and a local time. The URL is
// a secret: the page shows only its host, never the URL; an empty URL field keeps the saved one; "Remove the webhook" clears
// it and turns the brief off. A new URL is checked (https, the standard port, no user name or password, a public host whose
// every address is public) before it is sealed and saved; the Scheduler checks it again before each post.
import {
  BRIEF_FORMAT_LABELS,
  BRIEF_FORMATS,
  DEFAULT_BRIEF_TIME,
  isBriefFormat,
  isBriefTime,
  type BriefFormat,
  type BriefSetting,
} from "../modules/scheduler-jobs/brief.ts";
import type { Vetted, UrlRefusal } from "../modules/scheduler-jobs/ssrf.ts";

export const BRIEF_ACTION = "/api/reminders/brief";
export const BRIEF_ANCHOR = "morning-brief";
/** Where the settings live: ZJ's /admin Integrations tab. */
export const BRIEF_SETTINGS_PATH = "/admin?tab=integrations";

export const BRIEF_DONE_CODES = ["saved_on", "saved_off", "removed"] as const;
export type BriefDoneCode = (typeof BRIEF_DONE_CODES)[number];

export const BRIEF_DONE_WORDS: Record<BriefDoneCode, string> = {
  saved_on: "Morning brief saved. It is on.",
  saved_off: "Morning brief saved. It is off, so nothing is posted.",
  removed: "Webhook removed. The morning brief is off.",
};

export type BriefErrorCode = "owner_only" | "url_needed" | "bad_format" | "bad_time" | "failed" | UrlRefusal;

export const BRIEF_ERROR_WORDS: Record<BriefErrorCode, string> = {
  owner_only: "Only the workspace owner can change the morning brief.",
  url_needed: "Add a webhook address to turn the morning brief on.",
  bad_format: "Choose Slack, Discord or Zapier.",
  bad_time: "Choose a time such as 08:30.",
  failed: "The settings could not be saved right now. Nothing was changed. Try again in a moment.",
  bad_url: "That is not a web address. Copy the webhook address from Slack, Discord or Zapier.",
  too_long: "That address is too long. Copy the webhook address from Slack, Discord or Zapier.",
  not_https: "The webhook address must start with https://.",
  has_credentials: "Remove the user name and password from the webhook address.",
  bad_port: "Use a webhook address on the standard port (443).",
  private_name: "That address is a local or private name, so the brief cannot post to it. Use the public webhook address.",
  blocked_address: "That address points to a private, local or reserved network, so the brief cannot post to it. Use the public webhook address.",
  unresolved: "That address could not be found. Check it and try again.",
};

const one = (v: string | string[] | undefined | null): string | undefined => (Array.isArray(v) ? v[0] : (v ?? undefined));

export function briefNotice(query: Record<string, string | string[] | undefined>): { kind: "status" | "alert"; text: string } | null {
  const err = one(query.brief_error);
  if (err && Object.hasOwn(BRIEF_ERROR_WORDS, err)) return { kind: "alert", text: BRIEF_ERROR_WORDS[err as BriefErrorCode] };
  const done = one(query.brief);
  if (done && Object.hasOwn(BRIEF_DONE_WORDS, done)) return { kind: "status", text: BRIEF_DONE_WORDS[done as BriefDoneCode] };
  return null;
}

export function briefLocation(code: { done: BriefDoneCode } | { error: BriefErrorCode }): string {
  const q = "done" in code ? `brief=${code.done}` : `brief_error=${code.error}`;
  return `${BRIEF_SETTINGS_PATH}&${q}#${BRIEF_ANCHOR}`;
}

// ─── The view ───

export interface BriefSettingsView {
  action: string;
  enabled: boolean;
  format: BriefFormat;
  formats: { value: BriefFormat; label: string }[];
  time: string;
  timeZone: string;
  /** "Posting to hooks.slack.com" or "No webhook saved yet". Never the URL. */
  webhookWords: string;
  hasWebhook: boolean;
  /** The sentence under the heading. */
  status: string;
  /** What the brief holds, for the owner to read before turning it on. */
  contents: string;
}

export const BRIEF_CONTENTS =
  "Once a day at the time you choose, ActionPotential posts one message to your webhook: how many reminders are due, how many are overdue, how many drafts are waiting, and the first names of the people with a reminder due. It never includes a phone number, an email, a note or a deal. Nothing goes to your contacts.";

export function briefSettingsView(s: (BriefSetting & { timeZone: string }) | null): BriefSettingsView {
  const enabled = s?.enabled === true;
  const format = s?.format && isBriefFormat(s.format) ? s.format : "slack";
  const time = s?.localTime && isBriefTime(s.localTime) ? s.localTime : DEFAULT_BRIEF_TIME;
  const timeZone = s?.timeZone || "Asia/Kolkata";
  const hasWebhook = typeof s?.host === "string" && s.host !== "" && s.urlBox !== null;
  return {
    action: BRIEF_ACTION,
    enabled,
    format,
    formats: BRIEF_FORMATS.map((f) => ({ value: f, label: BRIEF_FORMAT_LABELS[f] })),
    time,
    timeZone,
    webhookWords: hasWebhook ? `Posting to ${s?.host}` : "No webhook saved yet",
    hasWebhook,
    status: enabled ? `On: a ${BRIEF_FORMAT_LABELS[format]} message at ${time} (${timeZone} time), within 15 minutes.` : "Off. Nothing is posted.",
    contents: BRIEF_CONTENTS,
  };
}

// ─── The route action ───

export interface BriefFormLike {
  get(name: string): unknown;
}

export interface BriefActionDeps {
  role: "owner" | "staff";
  current(): Promise<BriefSetting | null>;
  /** checkWebhookUrl and the DNS check of every address (vetWebhookUrl with node:dns lookup). */
  vet(url: string): Promise<Vetted>;
  /** sealWebhookUrl with the master key and the workspace id. */
  seal(url: string): string;
  save(next: BriefSetting): Promise<void>;
  onFailure?(e: unknown): void;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * POST /api/reminders/brief. Fields: `enabled` ("on" when ticked), `url` (empty keeps the saved one), `format`, `time`, and
 * `remove` ("1" clears the webhook and turns the brief off). Returns the 303 location. Nothing is saved on a refusal.
 */
export async function briefSaveAction(form: BriefFormLike, deps: BriefActionDeps): Promise<string> {
  if (deps.role !== "owner") return briefLocation({ error: "owner_only" });
  try {
    const current = await deps.current();
    if (str(form.get("remove")) === "1") {
      await deps.save({ enabled: false, format: current?.format ?? null, localTime: current?.localTime ?? null, urlBox: null, host: null });
      return briefLocation({ done: "removed" });
    }
    const enabled = str(form.get("enabled")) === "on";
    const format = str(form.get("format"));
    const time = str(form.get("time"));
    if (!isBriefFormat(format)) return briefLocation({ error: "bad_format" });
    if (!isBriefTime(time)) return briefLocation({ error: "bad_time" });
    const url = str(form.get("url")).trim();
    let urlBox = current?.urlBox ?? null;
    let host = current?.host ?? null;
    if (url !== "") {
      const vetted = await deps.vet(url);
      if (!vetted.ok) return briefLocation({ error: vetted.reason });
      urlBox = deps.seal(vetted.url.toString());
      host = vetted.host;
    }
    if (enabled && urlBox === null) return briefLocation({ error: "url_needed" });
    await deps.save({ enabled, format, localTime: time, urlBox, host });
    return briefLocation({ done: enabled ? "saved_on" : "saved_off" });
  } catch (e) {
    deps.onFailure?.(e);
    return briefLocation({ error: "failed" });
  }
}
