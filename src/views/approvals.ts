// View-model and actions for /approvals (task 16.5, AC-R11.1, AC-R11.2b, AC-R11.6, AC-R11.7, AC-R11.8, AC-R35.1). Pure: no I/O, no React.
// UNVERIFIED under Next.js. Nothing is sent: "Open in WhatsApp" and "Open in email" hand the text to the user's own app.
import { UNGROUNDED_REASON, WHATSAPP_REMINDER, type Draft, type DraftService } from "../modules/drafts/index.ts";
import { numberCheckView, type NumberCheckView } from "./draft-number-check.ts";
import type { WorkspaceContext } from "../platform/clock/index.ts";
import type { PageState } from "./imports.ts";
import type { BadgeKind } from "../../components/shell-model.ts";

export interface ApprovalRecord {
  draft: Draft;
  /** Name of the Person, or null. */
  personName: string | null;
  personStatus: "active" | "withdrawn" | "erased";
}

export interface ApprovalRowView {
  id: string;
  person: string;
  purposeLabel: string;
  channelLabel: string;
  /** Plain statement of the Consent_Gate answer (AC-R11.2b). */
  gateResult: string;
  tone: "waiting" | "good" | "bad";
  statusWord: string;
  /** The StatusBadge for the status; its word is `statusWord` (CR1-R12.1). */
  badge: BadgeKind;
  /** The reason a Draft is blocked, in plain words (AC-R11.6). Null otherwise. */
  blockedReason: string | null;
  subject: string | null;
  /** The part the user can edit. Null for a Person who withdrew or was erased. */
  text: string | null;
  /** The text was written by a Simulator port, so it shows the *Simulated* tag (CR1-R14.2, AC-R34.15). */
  simulated: boolean;
  /** The footer the service added (sender, stop line, receipt link). */
  footer: string | null;
  evidence: string[];
  canApprove: boolean;
  /**
   * CR1-R38.2: the draft guard's number rule on the stored text, for a draft that can still be approved or edited. When it
   * finds a number no source holds, Approve is drawn disabled with the reason (the service refuses it too).
   */
  numbers: NumberCheckView | null;
  canEdit: boolean;
  canSkip: boolean;
  /** "Open in WhatsApp" or "Open in email" once approved (AC-R11.7), with the plain note that the App itself sends nothing (AC-R11.3). */
  handOver: { label: string; note: string; simulated: boolean } | null;
  /** The WhatsApp policy reminder (AC-R11.8), on WhatsApp Drafts only. */
  reminder: string | null;
}

export interface ApprovalsPageView {
  state: PageState;
  sentence: string;
  rows: ApprovalRowView[];
  action: { label: string; href: string } | null;
}

export const PURPOSE_LABELS: Record<string, string> = {
  follow_up: "Follow-up",
  marketing_email: "Marketing email",
  marketing_whatsapp: "Marketing on WhatsApp",
  event_updates: "Event updates",
  admissions_updates: "Admissions updates",
};
export const CHANNEL_LABELS: Record<string, string> = { whatsapp: "WhatsApp", email: "Email" };
const SEPARATOR = "\n\n---\n";
export const OPEN_STATUSES: readonly string[] = ["waiting", "approved", "blocked"];

export function splitBody(body: string): { text: string; footer: string } {
  const i = body.lastIndexOf(SEPARATOR);
  return i < 0 ? { text: body, footer: "" } : { text: body.slice(0, i), footer: body.slice(i + SEPARATOR.length) };
}

/** The hand-over button and its note. Opening the user's own app is the only way a message leaves (AC-R11.3). */
export function handOverButton(channel: string): { label: string; note: string } {
  const app = channel === "whatsapp" ? "WhatsApp" : "email app";
  return {
    label: channel === "whatsapp" ? "Open in WhatsApp" : "Open in email",
    // CR2-R9.1: opening is not sending; the user confirms with "I sent it" under "After hand-over".
    note: `This opens your own ${app} with the message filled in, for you to send. Once you have sent it, choose I sent it below. Nothing is sent by ActionPotential.`,
  };
}

/**
 * `sandbox`: the Workspace is in Sandbox_Mode (a Demo_Copy), whose people are synthetic, so the hand-over is labelled
 * Simulated (AC-R13.1, AC-R46.7). It still opens the user's own app; nothing is sent either way.
 */
export function approvalRow(r: ApprovalRecord, sandbox = false): ApprovalRowView {
  const d = r.draft;
  const gone = r.personStatus !== "active";
  const { text, footer } = splitBody(d.body);
  const blocked = d.status === "blocked";
  const approved = d.status === "approved";
  return {
    id: d.id,
    person: gone ? (r.personStatus === "erased" ? "A person whose details were erased" : "A person who withdrew") : (r.personName ?? "Someone in your people list"),
    purposeLabel: PURPOSE_LABELS[d.purpose] ?? "Other",
    channelLabel: CHANNEL_LABELS[d.channel] ?? d.channel,
    gateResult: blocked ? "Blocked: this message cannot go out" : "Allowed: they agreed to this kind of message on this channel",
    tone: blocked ? "bad" : approved ? "good" : "waiting",
    statusWord: blocked ? "Blocked" : approved ? "Approved" : "Waiting for you",
    badge: blocked ? "blocked" : approved ? "approved" : "approval_waiting",
    blockedReason: blocked ? (d.blockedReason ?? "The consent check could not confirm they agreed") : null,
    subject: gone ? null : d.subject,
    text: gone ? null : text,
    simulated: !gone && d.simulated,
    footer: gone || footer === "" ? null : footer,
    evidence: gone ? [] : d.evidenceRefs.slice(0, 10),
    canApprove: d.status === "waiting",
    numbers: !gone && (d.status === "waiting" || approved) ? numberCheckView(d, text) : null,
    canEdit: !gone && (d.status === "waiting" || approved),
    canSkip: d.status === "waiting" || approved,
    handOver: approved ? { ...handOverButton(d.channel), simulated: sandbox } : null,
    reminder: d.channel === "whatsapp" ? WHATSAPP_REMINDER : null,
  };
}

export function approvalsSentence(rows: Pick<ApprovalRowView, "statusWord">[]): string {
  if (rows.length === 0) return "No drafts are waiting for you";
  const waiting = rows.filter((r) => r.statusWord === "Waiting for you").length;
  const blocked = rows.filter((r) => r.statusWord === "Blocked").length;
  const parts: string[] = [];
  if (waiting > 0) parts.push(`${waiting} ${waiting === 1 ? "draft is" : "drafts are"} waiting for your approval`);
  if (blocked > 0) parts.push(`${blocked} ${blocked === 1 ? "is" : "are"} blocked`);
  const approved = rows.length - waiting - blocked;
  if (approved > 0) parts.push(`${approved} ${approved === 1 ? "is" : "are"} approved and ready to open`);
  return parts.join("; ");
}

export function approvalsPageView(load: { ok: true; records: ApprovalRecord[]; sandbox?: boolean } | { ok: false }): ApprovalsPageView {
  if (!load.ok) return { state: "error", sentence: "The drafts could not be loaded", rows: [], action: { label: "Try again", href: "/approvals" } };
  const sandbox = load.sandbox === true;
  const rows = load.records.filter((r) => OPEN_STATUSES.includes(r.draft.status)).map((r) => approvalRow(r, sandbox));
  if (rows.length === 0) return { state: "empty", sentence: approvalsSentence([]), rows, action: { label: "See stalled deals", href: "/revival" } };
  return { state: rows.some((r) => r.tone === "bad") ? "partial" : "ready", sentence: approvalsSentence(rows), rows, action: null };
}

// ---- Actions: approve, edit, skip, hand over ----

export interface ApprovalFormInput {
  action?: unknown;
  draftId?: unknown;
  body?: unknown;
  subject?: unknown;
}

export interface ApprovalActionDeps {
  service: DraftService;
  ctx: WorkspaceContext;
  /** The signed-in member, recorded as the approver. */
  memberId: string;
}

export interface ApprovalActionResult {
  /** Where to send the browser: the desk, or the user's own app after a hand over. */
  location: string;
  error?: string;
}

export const APPROVAL_ERRORS = {
  badForm: "Choose a draft and an action.",
  emptyText: "The message needs some text.",
  unavailable: "This could not be done right now. Nothing was changed. Try again later.",
  noLink: "A link to your own app could not be made for this person.",
  tooLong: "Keep the message under 5000 characters.",
  refused: "This was not allowed. The reason is shown on the draft.",
  // CR1-R38.2: the server's own number check refused Approve or Save. Nothing was changed.
  ungrounded: "Blocked: a number in the message is not in any source, so nothing was changed. Remove it or confirm it from a source.",
} as const;
export const MAX_BODY_CHARS = 5000;
export const MAX_SUBJECT_CHARS = 200;

export type ApprovalErrorCode = keyof typeof APPROVAL_ERRORS;
/** The page shows only text from the fixed table above, never text taken from the URL. */
export const approvalErrorMessage = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(APPROVAL_ERRORS, code) ? APPROVAL_ERRORS[code as ApprovalErrorCode] : null;

const back = (code: ApprovalErrorCode): ApprovalActionResult => ({ location: `/approvals?error=${code}`, error: APPROVAL_ERRORS[code] });
const DESK: ApprovalActionResult = { location: "/approvals" };
/** Only these links may leave the app, and only as the user's own WhatsApp or mail app (AC-R11.7). */
export const safeHandOverLink = (l: string): boolean => /^https:\/\/wa\.me\/\d{6,15}\?text=/.test(l) || /^mailto:[^\s]+/.test(l);

/** The caller has already checked the session and the same-origin rule. The Consent_Gate runs inside the service on every step. */
export async function approvalAction(deps: ApprovalActionDeps, form: ApprovalFormInput): Promise<ApprovalActionResult> {
  const id = typeof form.draftId === "string" ? form.draftId : "";
  const action = typeof form.action === "string" ? form.action : "";
  if (!id || !["approve", "edit", "skip", "handover"].includes(action)) return back("badForm");
  try {
    if (action === "approve") {
      const r = await deps.service.approve(id, deps.memberId, deps.ctx);
      return r.ok ? DESK : back(r.reason === UNGROUNDED_REASON ? "ungrounded" : "refused");
    }
    if (action === "skip") {
      await deps.service.skip(id, deps.ctx);
      return DESK;
    }
    if (action === "edit") {
      const body = typeof form.body === "string" ? form.body.trim() : "";
      if (!body) return back("emptyText");
      if (body.length > MAX_BODY_CHARS) return back("tooLong");
      const subject = typeof form.subject === "string" ? form.subject.trim().slice(0, MAX_SUBJECT_CHARS) : undefined;
      const r = await deps.service.edit(id, { body, subject }, deps.ctx);
      return r.ok ? DESK : back(r.reason === UNGROUNDED_REASON ? "ungrounded" : "refused");
    }
    const h = await deps.service.handOver(id, deps.ctx);
    if (!h.ok) return back("refused");
    return safeHandOverLink(h.link) ? { location: h.link } : back("noLink");
  } catch {
    return back("unavailable");
  }
}
