// View-models and actions for /events, /events/new and /events/[id] (task 15.1, AC-R2.1a, AC-R2.1b, AC-R2.2a, AC-R2.2b, AC-R2.6,
// AC-R14.2, AC-R35.1; CR-01 task 44.1: AC-R2.3, AC-R2.4b, CR1-R46.1). Pure: no I/O, no React.
// The college fair kind switches on the age rule (AC-R38) and has a minimal template (COLLEGE_FAIR_TEMPLATE): its default
// purposes and the notice sentence about under-18s. The general Event templates (original task 41) are not built.
// The poster carries the Booth_QR (src/views/booth-qr.ts) and the booth address in large type under it.
import { createHash, createHmac, randomUUID } from "node:crypto";
import { requireOwnerPage, RoleError, type Role } from "../platform/auth/roles.ts";
import { hashToken } from "../platform/security/tokens.ts";
import { requireGrievanceContact, WORKSPACE_SETTINGS_HREF, type SettingsStore, type WorkspaceSettings } from "./settings.ts";
import { boothQr, type BoothQr } from "./booth-qr.ts";

export const EVENT_KINDS = ["trade_show", "corporate", "institutional", "college_fair", "other"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const KIND_LABELS: Record<EventKind, string> = {
  trade_show: "Trade show",
  corporate: "Corporate event",
  institutional: "School or college event",
  college_fair: "College fair (asks every visitor if they are 18 or older)",
  other: "Other",
};

/** True when the age rule of AC-R38 applies to every Capture at the Event (AC-R2.3). */
export const asksAge = (kind: EventKind | string): boolean => kind === "college_fair";

/**
 * The college fair template (AC-R2.4b, PRD 9.1 template table): the purposes the Visitor_Form offers an adult, and the sentence
 * added to the notice so visitors under 18 know what happens. Tags and the other templates are original task 41.
 */
export const COLLEGE_FAIR_TEMPLATE = {
  purposes: ["follow_up", "admissions_updates"] as const,
  noticeAddition:
    "If you are under 18, we take only your name and the phone number or email address of your parent or guardian. " +
    "We contact nobody about you until your parent or guardian agrees through their own link, and then only about admissions.",
} as const;
export const EVENT_NAME_MAX = 120;
export const VENUE_MAX = 200;

/** Shown when the Workspace has not written its own text. Plain words, no promises about outcomes. */
export const STANDARD_NOTICE =
  "We are collecting your name and contact details so that we can follow up with you about the things you tick below. " +
  "We use them only for those reasons. You can change your mind at any time with the link on your receipt, " +
  "and the contact at the bottom of this page will hear any complaint.";

export interface EventRow {
  id: string;
  name: string;
  kind: EventKind;
  venue: string | null;
  startsOn: string | null;
  endsOn: string | null;
  noticeText: string;
  noticeVersion: string;
  createdAt: string;
}

export interface NewEvent {
  id: string;
  name: string;
  kind: EventKind;
  venue: string | null;
  startsOn: string | null;
  endsOn: string | null;
  noticeText: string;
  noticeVersion: string;
  tokenHash: Buffer;
}

export interface EventStore {
  list(workspaceId: string): Promise<EventRow[]>;
  get(workspaceId: string, id: string): Promise<EventRow | null>;
  /** Writes the event, its visitor_form token and one Audit_Log row in the same transaction. */
  create(workspaceId: string, actor: string, event: NewEvent): Promise<void>;
}

/**
 * The notice for an Event: the Workspace text if it wrote one, else the standard text, and for a college fair the template's
 * sentence about under-18s after it. The version names the exact words.
 */
export function noticeFor(s: Pick<WorkspaceSettings, "consentNoticeDefault">, kind?: EventKind): { text: string; version: string } {
  const base = (s.consentNoticeDefault ?? "").trim() || STANDARD_NOTICE;
  const text = kind !== undefined && asksAge(kind) ? `${base} ${COLLEGE_FAIR_TEMPLATE.noticeAddition}` : base;
  return { text, version: `n1-${createHash("sha256").update(text, "utf8").digest("hex").slice(0, 12)}` };
}

/**
 * The Event's public token. It is derived (HMAC-SHA-256 of the Event id under the master key, cut to 128 bits) instead of drawn
 * at random, so the poster can show the same Booth_QR address again later while only the hash is stored (docs/decisions.md).
 */
export function eventToken(masterKey: string, workspaceId: string, eventId: string): { token: string; hash: Buffer } {
  const token = createHmac("sha256", masterKey).update(`event-token:v1:${workspaceId}:${eventId}`).digest().subarray(0, 16).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function boothUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/c/e/${token}`;
}

/**
 * The visitor QR Expo Mode shows after a not-asked capture (CR-02 W1-E1, CR2-R12.1): the event's own booth form address and its
 * QR, the same code as the poster and the standee. Null when the address cannot be encoded.
 */
export function visitorQrFor(baseUrl: string, masterKey: string, workspaceId: string, eventId: string): { url: string; size: number; path: string } | null {
  const url = boothUrl(baseUrl, eventToken(masterKey, workspaceId, eventId).token);
  const qr = boothQr(url);
  return qr ? { url, size: qr.size, path: qr.path } : null;
}

export interface EventInput {
  name?: string;
  kind?: string;
  venue?: string;
  startsOn?: string;
  endsOn?: string;
}

/**
 * Fixed messages for /events/new?error=<code>. The page shows only text from this table, never text taken from the URL
 * (the settingsErrorText pattern), so a crafted link cannot put words on the page.
 */
export const EVENT_ERRORS = {
  name: `Enter an event name of up to ${EVENT_NAME_MAX} characters.`,
  kind: "Choose the kind of event.",
  venue: `Keep the venue under ${VENUE_MAX} characters.`,
  start: "Enter the start date as year-month-day, for example 2026-03-14.",
  end: "Enter the end date as year-month-day, for example 2026-03-15.",
  order: "The end date cannot be before the start date.",
  unavailable: "The event could not be saved right now. Try again.",
} as const;
export type EventErrorCode = keyof typeof EVENT_ERRORS;

export const eventErrorText = (code: string | undefined): string | null =>
  typeof code === "string" && Object.hasOwn(EVENT_ERRORS, code) ? EVENT_ERRORS[code as EventErrorCode] : null;

export type EventParse =
  | { ok: true; value: { name: string; kind: EventKind; venue: string | null; startsOn: string | null; endsOn: string | null } }
  | { ok: false; error: string; code: EventErrorCode };

export function validDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

const refuse = (code: EventErrorCode): EventParse => ({ ok: false, error: EVENT_ERRORS[code], code });

export function parseEvent(input: EventInput): EventParse {
  const name = (input.name ?? "").trim();
  if (name === "" || name.length > EVENT_NAME_MAX) return refuse("name");
  const kind = (input.kind ?? "").trim();
  if (!(EVENT_KINDS as readonly string[]).includes(kind)) return refuse("kind");
  const venue = (input.venue ?? "").trim();
  if (venue.length > VENUE_MAX) return refuse("venue");
  const startsOn = (input.startsOn ?? "").trim();
  const endsOn = (input.endsOn ?? "").trim();
  if (startsOn !== "" && !validDate(startsOn)) return refuse("start");
  if (endsOn !== "" && !validDate(endsOn)) return refuse("end");
  if (startsOn !== "" && endsOn !== "" && endsOn < startsOn) return refuse("order");
  return {
    ok: true,
    value: { name, kind: kind as EventKind, venue: venue === "" ? null : venue, startsOn: startsOn === "" ? null : startsOn, endsOn: endsOn === "" ? null : endsOn },
  };
}

export interface EventsDeps {
  store: EventStore;
  settings: Pick<SettingsStore, "get">;
  masterKey: string;
  newId?: () => string;
}

export interface EventResult {
  ok: boolean;
  /** Redirect target for the POST route. */
  location: string;
  message: string;
}

export async function createEventAction(
  deps: EventsDeps,
  session: { workspaceId: string; role: Role; userId: string },
  input: EventInput,
): Promise<EventResult> {
  try {
    requireOwnerPage(session.role, "/events/new");
  } catch (e) {
    // The page shows the owner-only refusal to a staff member (CR1-R13.1).
    if (e instanceof RoleError) return { ok: false, location: "/events/new", message: e.message };
    throw e;
  }
  const parsed = parseEvent(input);
  if (!parsed.ok) return { ok: false, location: `/events/new?error=${parsed.code}`, message: parsed.error };
  const settings = await deps.settings.get(session.workspaceId);
  const guard = requireGrievanceContact(settings);
  if (!guard.ok || !settings) return { ok: false, location: guard.ok ? WORKSPACE_SETTINGS_HREF : guard.href, message: guard.ok ? "Settings could not be loaded." : guard.reason };
  const id = (deps.newId ?? randomUUID)();
  const notice = noticeFor(settings, parsed.value.kind);
  await deps.store.create(session.workspaceId, session.userId, {
    id,
    ...parsed.value,
    noticeText: notice.text,
    noticeVersion: notice.version,
    tokenHash: eventToken(deps.masterKey, session.workspaceId, id).hash,
  });
  return { ok: true, location: `/events/${id}`, message: "Event created." };
}

export interface EventListItem {
  id: string;
  name: string;
  kindLabel: string;
  when: string;
  href: string;
  /** Expo Mode for the event (CR2-R12.2): the link an offline launch follows into a cached capture screen. */
  captureHref: string;
}

/** The most events whose capture screens the event list asks the service worker to keep (newest first). */
export const OFFLINE_CAPTURE_PAGES = 20;

export interface EventsListView {
  state: "empty" | "ready";
  sentence: string;
  items: EventListItem[];
  /** The owner sees "Add an event"; staff do not. */
  canCreate: boolean;
  /** Set while the grievance contact is missing: adding an event is refused until it is set. */
  needsGrievance: string | null;
  /** The capture pages the service worker keeps for an offline launch (CR2-R12.2), at most OFFLINE_CAPTURE_PAGES. */
  offlinePaths: string[];
}

export function whenText(startsOn: string | null, endsOn: string | null): string {
  if (startsOn && endsOn && startsOn !== endsOn) return `${startsOn} to ${endsOn}`;
  return startsOn ?? endsOn ?? "No dates set";
}

export function eventsListView(role: Role, rows: EventRow[], settings: Pick<WorkspaceSettings, "grievanceContact"> | null): EventsListView {
  const guard = requireGrievanceContact(settings);
  return {
    state: rows.length === 0 ? "empty" : "ready",
    sentence: rows.length === 0 ? "No events yet. Add one to get a booth poster and a sign-up page." : `${rows.length} ${rows.length === 1 ? "event" : "events"}.`,
    items: rows.map((r) => ({ id: r.id, name: r.name, kindLabel: KIND_LABELS[r.kind] ?? r.kind, when: whenText(r.startsOn, r.endsOn), href: `/events/${r.id}`, captureHref: `/capture/${r.id}` })),
    canCreate: role === "owner",
    needsGrievance: guard.ok ? null : guard.reason,
    offlinePaths: rows.slice(0, OFFLINE_CAPTURE_PAGES).map((r) => `/capture/${r.id}`),
  };
}

export interface NewEventView {
  kinds: { value: EventKind; label: string }[];
  /** Shown above the form; when set the form is not offered. */
  blocked: { reason: string; href: string } | null;
  noticePreview: string;
  /** What the college fair template adds to the notice (AC-R2.4b). */
  collegeFairNote: string;
}

export function newEventView(role: Role, settings: WorkspaceSettings | null): NewEventView {
  requireOwnerPage(role, "/events/new");
  const guard = requireGrievanceContact(settings);
  return {
    kinds: EVENT_KINDS.map((value) => ({ value, label: KIND_LABELS[value] })),
    blocked: guard.ok ? null : { reason: guard.reason, href: guard.href },
    noticePreview: noticeFor(settings ?? { consentNoticeDefault: null }).text,
    collegeFairNote: `At a college fair the form first asks "Are you 18 or older?", and this is added to the notice: ${COLLEGE_FAIR_TEMPLATE.noticeAddition}`,
  };
}

export interface PosterView {
  heading: string;
  kindLabel: string;
  venue: string | null;
  when: string;
  callToAction: string;
  url: string;
  /** The booth address as a QR code; null only if it cannot be encoded, and then the poster shows the address alone. */
  qrImage: BoothQr | null;
  /** Accessible name of the QR image. */
  qrLabel: string;
  noticeHeading: string;
  noticeText: string;
  grievanceLine: string;
  legal: string;
}

export interface EventDetailView {
  event: { id: string; name: string; kindLabel: string; venue: string | null; when: string };
  poster: PosterView;
}

export function eventDetailView(row: EventRow, settings: Pick<WorkspaceSettings, "grievanceContact" | "name">, baseUrl: string, masterKey: string, workspaceId: string): EventDetailView {
  const url = boothUrl(baseUrl, eventToken(masterKey, workspaceId, row.id).token);
  const kindLabel = KIND_LABELS[row.kind] ?? row.kind;
  const when = whenText(row.startsOn, row.endsOn);
  return {
    event: { id: row.id, name: row.name, kindLabel, venue: row.venue, when },
    poster: {
      heading: row.name,
      kindLabel,
      venue: row.venue,
      when,
      callToAction: "Share your details and choose how we may stay in touch.",
      url,
      qrImage: boothQr(url),
      qrLabel: "QR code that opens the booth address printed below it",
      noticeHeading: "What happens to your details",
      noticeText: row.noticeText,
      grievanceLine: settings.grievanceContact ? `${settings.name} grievance contact: ${settings.grievanceContact}` : `${settings.name}: ask the staff for the grievance contact.`,
      legal: "Not legal advice.",
    },
  };
}
