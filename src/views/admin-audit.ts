// View-model for the /admin Audit log tab (CR-01 task 52.4; CR1-R51.2, CR1-R51.3, OD-W tab 6, AC-R33.9). Pure.
// The rows are masked when written (recordAudit, maskPersonal), and nothing here unmasks them: a masked value shows as
// "hidden", and the summary keeps only short scalar values, counts and the field names.
// Filters are plain GET values on /admin?tab=audit: `action` (a prefix such as `draft.` or one code), `person` (a person id),
// `from` and `to` (dates in the workspace's time zone, both included) and `page` (50 rows a page).
import { adminTabHref } from "./admin-hrefs.ts";
import { zonedDateTime } from "./zoned-time.ts";

export const AUDIT_PAGE_SIZE = 50;
/** Deeper pages than this are refused as a page number, so an OFFSET can never be made huge from the URL. */
export const MAX_AUDIT_PAGE = 2000;

export interface AuditQuery {
  page: number;
  /** A code prefix ending in "." (`draft.`) or one full code (`draft.approve`); null for every action. */
  action: string | null;
  person: string | null;
  /** YYYY-MM-DD in the workspace's time zone, both included. */
  from: string | null;
  to: string | null;
}

export interface AuditRecord {
  id: string;
  at: string;
  actor: string;
  /** The member's role when the actor is a member of this workspace (members.id or members.user_id), else null. */
  actorRole: "owner" | "staff" | null;
  /** The member's sign-in email while they are an active member (member_emails), else null. Members hold no name. */
  actorEmail: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
}

export interface AuditPage {
  rows: AuditRecord[];
  hasMore: boolean;
  timeZone: string;
}

const ACTION_FILTER = /^[a-z][a-z_]{0,40}\.([a-z][a-z_]{0,60})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

const realDate = (s: string | undefined): string | null => {
  const m = YMD.exec(s ?? "");
  if (!m) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? (s as string) : null;
};

/** Reads the filters from the query. Anything malformed is dropped (no filter), never echoed back. */
export function parseAuditQuery(q: Record<string, string | undefined>): AuditQuery {
  const n = Number(q.page);
  const page = Number.isInteger(n) && n >= 1 && n <= MAX_AUDIT_PAGE ? n : 1;
  const action = q.action && ACTION_FILTER.test(q.action) ? q.action : null;
  const person = q.person && UUID.test(q.person) ? q.person.toLowerCase() : null;
  let from = realDate(q.from);
  let to = realDate(q.to);
  // Swapped dates are read as the range the owner meant.
  if (from && to && from > to) [from, to] = [to, from];
  return { page, action, person, from, to };
}

/** Every action code the App writes (grep recordAudit and the definer functions), in plain words. */
export const ACTION_WORDS: Readonly<Record<string, string>> = {
  "capture.photo_purge": "Unconfirmed card photo deleted",
  "capture.note_edit": "Card note edited after sync",
  "capture.review_confirm": "Card confirmed and its photo deleted",
  "capture.sync": "Card captured",
  "capture.voice_note": "Voice note transcribed and its audio deleted",
  "capture.review_name": "Name typed on a card that could not be read",
  "card_batch.create": "Card batch started with its cost estimate",
  "card_batch.confirm": "Card batch confirmed",
  "capture.handshake_link": "Visitor linked their consent to a booth capture",
  "capture.handshake_issue": "Visitor QR made for a booth capture",
  "opportunity.value_change": "Deal value edited",
  "person.create_manual": "Person added by hand",
  "campaign.create": "Campaign saved",
  "campaign.launch_wave": "Campaign wave launched: drafts wait on the desk",
  "export.csv": "CSV export downloaded",
  "capture.review_remove": "Unreadable card removed and its photo deleted",
  "reminder.schedule": "Reminder set",
  "reminder.snooze": "Reminder snoozed",
  "reminder.done": "Reminder marked done",
  "consent.demo_reconsent": "Consent given again in the demo",
  "demo.create": "Demo copy made",
  "draft.approve": "Draft approved",
  "draft.block": "Draft blocked by the consent check",
  "draft.create": "Draft written",
  "draft.edit": "Draft edited",
  "draft.hand_over": "Draft handed over",
  "draft.outcome": "Outcome recorded",
  "draft.skip": "Draft skipped",
  "erasure_request.complete": "Erasure request completed",
  "erasure_request.create": "Erasure requested",
  "event.create": "Event added",
  "guardian_request.confirm": "Guardian agreed on their link",
  "guardian_request.create": "Guardian link made",
  "guardian_request.expire": "Guardian link expired",
  "import.answer": "Import question answered",
  "import.contact_added": "Phone or email added to an imported chat contact",
  "import.receive": "Uploaded import file received",
  "import.start": "Import started",
  "invite.revoke": "Invite withdrawn",
  "mcp_key.create": "MCP key created",
  "mcp_key.revoke": "MCP key revoked",
  "member.invite": "Member invited",
  "member.join": "Member joined from an invite",
  "member.remove": "Member removed",
  "member.reset_link": "Password reset link made for a member",
  "member.role_change": "Member's role changed",
  "opportunity.move": "Deal moved to another stage",
  "own_identifier.add": "Business detail added",
  "own_identifier.remove": "Business detail removed",
  "password.reset": "Password changed with a reset link, every session signed out",
  "password.reset_mail_failed": "Password reset mail could not be sent",
  "password.reset_mailed": "Password reset link mailed to the account's own address",
  "password.reset_requested": "Password reset asked for",
  "person.create_from_card": "Person added from a card",
  "person.create_from_visitor_form": "Person added from the booth form",
  "person.handshake_details": "Visitor details added from their handshake answer",
  "person.erase": "Person's details erased",
  "person.legal_hold_clear": "Legal hold removed",
  "person.legal_hold_set": "Legal hold recorded",
  "person.minor_flag": "Marked as a minor",
  "person.status_change": "Person's status changed",
  "person.unstitch": "Merge undone",
  "person.withdraw": "Withdrawal recorded",
  "plan_request.create": "Plan change requested",
  "retention.run": "Retention job deleted or redacted data past its keeping period",
  "review.accept_all": "All high-confidence details accepted",
  "review.confirm": "Detail confirmed",
  "review.edit": "Detail edited and confirmed",
  "review.keep_apart": "Kept apart by a reviewer",
  "review.merge": "Merged by a reviewer",
  "review.reject": "Detail rejected",
  "settings.update": "Workspace settings changed",
  "workspace.go_live": "Workspace went live",
  "workspace.return_to_sandbox": "Workspace returned to Sandbox mode",
  "workspace.signing_key_rotate": "Signing key rotated",
};

/** Plain words for a code; an unknown code (a newer release's rows) gets a readable fallback built from the code. */
export function actionWords(code: string): string {
  if (Object.hasOwn(ACTION_WORDS, code)) return ACTION_WORDS[code];
  const words = code.replace(/[._]+/g, " ").trim();
  return words === "" ? "Change" : words[0].toUpperCase() + words.slice(1);
}

/** The action filter's choices: one per code family, in plain words. */
export const ACTION_FILTERS: readonly { value: string; label: string }[] = [
  { value: "", label: "All actions" },
  { value: "person.", label: "People" },
  { value: "draft.", label: "Drafts and outcomes" },
  { value: "review.", label: "Review" },
  { value: "capture.", label: "Cards" },
  { value: "reminder.", label: "Reminders" },
  { value: "campaign.", label: "Campaigns" },
  { value: "export.", label: "Exports" },
  { value: "import.", label: "Imports" },
  { value: "event.", label: "Events" },
  { value: "opportunity.", label: "Deals" },
  { value: "erasure_request.", label: "Erasure requests" },
  { value: "consent.", label: "Consent" },
  { value: "mcp_key.", label: "MCP keys" },
  { value: "member.", label: "Members" },
  { value: "invite.", label: "Invites" },
  { value: "settings.", label: "Settings" },
  { value: "own_identifier.", label: "Business details" },
  { value: "workspace.", label: "Go live" },
  { value: "plan_request.", label: "Plan requests" },
  { value: "demo.", label: "Demo copy" },
];

const ENTITY_WORDS: Record<string, string> = {
  capture: "Card",
  draft: "Draft",
  erasure_request: "Erasure request",
  event: "Event",
  fact: "Detail",
  guardian_request: "Guardian request",
  import: "Import",
  invite: "Invite",
  mcp_key: "MCP key",
  member: "Member",
  merge: "Merge",
  opportunity: "Deal",
  own_identifier: "Business detail",
  person: "Person",
  plan_request: "Plan request",
  workspace: "Workspace",
};

export const entityWords = (e: string): string => ENTITY_WORDS[e] ?? (e.replace(/_/g, " ") || "Record");

/**
 * Who made the change: a member by role and, while they are an active member, the sign-in email they are listed by on the
 * Members tab (members hold no name); a Visitor (a person acting on their own receipt or form, never named); the MCP server;
 * or the App itself. A member who has left shows by role only.
 */
export function actorWords(actor: string, role: AuditRecord["actorRole"], email: string | null = null): string {
  const roleWord = role === "owner" ? "Owner" : role === "staff" ? "Staff member" : null;
  if (roleWord) return email ? `${email} (${roleWord.toLowerCase()})` : roleWord;
  if (actor.startsWith("person:")) return "Visitor";
  // ops_set_live (migration 0040): the site's operator, never named to the workspace.
  if (actor === "operator" || actor.startsWith("operator:")) return "Site operator";
  if (actor === "mcp" || actor.startsWith("mcp:")) return "MCP";
  if (actor === "system" || actor.startsWith("system:") || actor.startsWith("job:") || actor === "") return "System";
  const id = actor.startsWith("staff:") ? actor.slice(6) : actor;
  return UUID.test(id) || /^[\w-]{1,64}$/.test(id) ? "Former member" : "System";
}

const MASKED = "[masked]";
const SUMMARY_KEYS = 4;
const VALUE_CHARS = 24;

/** One value in a summary: masked values stay hidden, long or nested values become a short description. */
function brief(v: unknown): string {
  if (v === undefined) return "none";
  if (v === null) return "none";
  if (v === MASKED) return "hidden";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "a number";
  if (typeof v === "string") {
    if (UUID.test(v)) return `…${v.slice(-6)}`;
    const s = v.replace(/\s+/g, " ").trim();
    return s.length > VALUE_CHARS ? `${s.slice(0, VALUE_CHARS - 1)}…` : s || "empty";
  }
  if (Array.isArray(v)) return v.length === 1 ? "1 item" : `${v.length} items`;
  return "details";
}

const objectOf = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * A short before and after summary: up to four fields, changed fields first, as `field: before → after` (or `field: value` when
 * only one side has it). Fields whose values did not change are left out when something else changed.
 */
export function changeSummary(before: unknown, after: unknown): string {
  const b = objectOf(before);
  const a = objectOf(after);
  if (!b && !a) return before === null && after === null ? "No details recorded" : `${brief(before)} → ${brief(after)}`;
  const keys = [...new Set([...Object.keys(b ?? {}), ...Object.keys(a ?? {})])];
  const same = (k: string): boolean => JSON.stringify(b?.[k]) === JSON.stringify(a?.[k]);
  const changed = keys.filter((k) => !same(k));
  const shown = (changed.length > 0 ? changed : keys).slice(0, SUMMARY_KEYS);
  if (shown.length === 0) return "No details recorded";
  const parts = shown.map((k) => {
    const label = k.replace(/_/g, " ");
    if (!b || !(k in b)) return `${label}: ${brief(a?.[k])}`;
    if (!a || !(k in a)) return `${label}: ${brief(b[k])} → none`;
    return same(k) ? `${label}: ${brief(a[k])}` : `${label}: ${brief(b[k])} → ${brief(a[k])}`;
  });
  const more = (changed.length > 0 ? changed.length : keys.length) - shown.length;
  return parts.join("; ") + (more > 0 ? `; ${more} more` : "");
}

export interface AuditRowView {
  id: string;
  at: string;
  atIso: string;
  actor: string;
  action: string;
  code: string;
  entity: string;
  /** The last characters of the record id, or null when the row names none. */
  entityRef: string | null;
  /** A link that filters the log to this person, for a row about a person. */
  personHref: string | null;
  summary: string;
}

export interface AuditTabView {
  rows: AuditRowView[];
  empty: string | null;
  sentence: string;
  timeZone: string;
  filters: AuditQuery;
  actionChoices: readonly { value: string; label: string }[];
  /** True when the action filter is a code the choices do not list (one action picked from a row). */
  customAction: string | null;
  clearHref: string | null;
  prevHref: string | null;
  nextHref: string | null;
}

const ref = (id: string | null): string | null => (id ? `…${id.replace(/-/g, "").slice(-8)}` : null);

/** The query values that keep the current filters, for links and the pager. */
const filterParams = (f: AuditQuery): Record<string, string | null> => ({ action: f.action, person: f.person, from: f.from, to: f.to });

export const auditHref = (f: AuditQuery, page = 1): string => adminTabHref("audit", { ...filterParams(f), page: page > 1 ? page : null });

export function auditRowView(r: AuditRecord, timeZone: string, filters: AuditQuery): AuditRowView {
  const personId = r.entity === "person" && r.entityId && UUID.test(r.entityId) ? r.entityId : null;
  return {
    id: r.id,
    at: zonedDateTime(r.at, timeZone),
    atIso: r.at,
    actor: actorWords(r.actor, r.actorRole, r.actorEmail),
    action: actionWords(r.action),
    code: r.action,
    entity: entityWords(r.entity),
    entityRef: ref(r.entityId),
    personHref: personId && filters.person !== personId ? auditHref({ ...filters, person: personId, page: 1 }) : null,
    summary: changeSummary(r.before, r.after),
  };
}

export function auditTabView(p: AuditPage | null, filters: AuditQuery): AuditTabView {
  const filtered = filters.action !== null || filters.person !== null || filters.from !== null || filters.to !== null;
  const base = {
    timeZone: p?.timeZone ?? "UTC",
    filters,
    actionChoices: ACTION_FILTERS,
    customAction: filters.action && !ACTION_FILTERS.some((c) => c.value === filters.action) ? filters.action : null,
    clearHref: filtered ? adminTabHref("audit") : null,
  };
  if (!p) {
    return { ...base, rows: [], empty: null, sentence: "The audit log could not be loaded right now. Nothing was changed. Try again in a moment.", prevHref: null, nextHref: null };
  }
  const rows = p.rows.map((r) => auditRowView(r, p.timeZone, filters));
  const first = (filters.page - 1) * AUDIT_PAGE_SIZE + 1;
  const sentence =
    rows.length === 0
      ? filters.page > 1
        ? "There are no rows on this page."
        : filtered
          ? "No rows match these filters."
          : "No changes are recorded yet."
      : `Rows ${first} to ${first + rows.length - 1}, newest first${filtered ? ", filtered" : ""}. Personal values are masked when each row is written.`;
  return {
    ...base,
    rows,
    empty: rows.length === 0 ? (filtered ? "Clear the filters to see every row." : "Each change in the workspace writes one row here.") : null,
    sentence,
    prevHref: filters.page > 1 ? auditHref(filters, filters.page - 1) : null,
    nextHref: p.hasMore && filters.page < MAX_AUDIT_PAGE ? auditHref(filters, filters.page + 1) : null,
  };
}
