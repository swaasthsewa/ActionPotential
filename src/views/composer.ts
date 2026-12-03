// The manual draft composer's view logic (CR-02 W2-B4; CR2-R19.1). Pure: no I/O, no React. Two halves:
//   - composerView, run on the server, turns the person's purposes x channels answer (src/modules/drafts/compose-options.ts)
//     into labelled choices: only the purposes the person has a basis for are enabled, each disabled one with its reason;
//   - the selection rules, the live check's request and answer, and the Save rule, run by the island
//     (components/approvals/composer.tsx) as the user types.
// Browser safe: the runtime import is draft-number-check-client.ts only (the rest are types), so the island never pulls the
// drafts module or node:crypto into the browser bundle. The server still decides: composeDraft runs the Consent_Gate, the
// injection check and the number check again on Save.
import type { BlockReason } from "../modules/drafts/contracts.ts";
import type { ComposeChannelOption, ComposeOptions } from "../modules/drafts/compose-options.ts";
import type { Channel, ConsentPurpose } from "../modules/consent/types.ts";
import { CHECK_ERRORS, type CheckTone } from "./draft-number-check-client.ts";

export { CHECK_DEBOUNCE_MS } from "./draft-number-check-client.ts";

/** Where the form posts (COMPOSE_ROUTE in src/modules/drafts/compose-form.ts; a unit test keeps the two equal). */
export const COMPOSER_ACTION = "/api/drafts/compose";
/** The live number check (POST /api/drafts/check, its composer branch). */
export const COMPOSER_CHECK = "/api/drafts/check";
/** The longest message and subject (MAX_COMPOSE_BODY and MAX_COMPOSE_SUBJECT; a unit test keeps them equal). */
export const COMPOSER_MAX_BODY = 5000;
export const COMPOSER_MAX_SUBJECT = 200;
/** The channels in the order the composer shows them. */
export const COMPOSER_CHANNELS: readonly Channel[] = ["whatsapp", "email"];

export interface ComposerLabels {
  purposes: Readonly<Record<string, string>>;
  channels: Readonly<Record<string, string>>;
}

export interface ComposerChannelView {
  channel: Channel;
  label: string;
  enabled: boolean;
  /** Why this channel cannot be used for the purpose, or null. */
  reason: string | null;
}

export interface ComposerPurposeView {
  purpose: ConsentPurpose;
  label: string;
  /** True when at least one channel is allowed. */
  enabled: boolean;
  /** Why no message of this kind can be drafted, or null when enabled. */
  reason: string | null;
  channels: ComposerChannelView[];
}

export interface ComposerSelection {
  purpose: ConsentPurpose;
  channel: Channel;
}

export interface ComposerView {
  personId: string;
  heading: string;
  sentence: string;
  /** False when no purpose is open on any channel: no form is shown. */
  canCompose: boolean;
  purposes: ComposerPurposeView[];
  /** The first choice: follow-up when it is open, else the first open purpose, on its first open channel. */
  initial: ComposerSelection | null;
  action: string;
  /** The page the form came from, for the 303 back (safeComposeBack checks it on the server). */
  back: string;
  maxBody: number;
  maxSubject: number;
}

const app = (c: Channel): string => (c === "whatsapp" ? "WhatsApp" : "email");

/** The words for one refused channel of a purpose. */
export function channelReason(reason: BlockReason, channel: Channel): string {
  switch (reason) {
    case "no_channel":
      return channel === "whatsapp" ? "There is no WhatsApp number on file for them." : "There is no email address on file for them.";
    case "no_basis":
      return `They have not agreed to this on ${app(channel)}.`;
    default:
      return wholeReason(reason);
  }
}

/** The words when every channel of a purpose is refused for the same reason. */
function wholeReason(reason: BlockReason): string {
  switch (reason) {
    case "no_basis":
      return "They have not agreed to this kind of message.";
    case "withdrawn":
      return "They withdrew their consent for this kind of message.";
    case "minor":
      return "They are marked as under 18. Only a follow-up their guardian agreed to is allowed.";
    case "clear_no":
      return "They said a clear no, so no message can be drafted.";
    case "no_channel":
      return "There is no WhatsApp number or email address on file for them.";
    default:
      return "This kind of message cannot be drafted right now.";
  }
}

/** Why a purpose is disabled: one sentence when its channels agree, else one per channel, WhatsApp first. */
export function purposeReason(channels: readonly ComposeChannelOption[]): string | null {
  const refused = COMPOSER_CHANNELS.map((c) => channels.find((x) => x.channel === c)).filter((x): x is ComposeChannelOption => x !== undefined);
  if (refused.length === 0 || refused.some((c) => c.allowed)) return null;
  const reasons = refused.map((c) => c.reason ?? "no_basis");
  if (reasons.every((r) => r === reasons[0])) return wholeReason(reasons[0] as BlockReason);
  return refused.map((c) => channelReason(c.reason ?? "no_basis", c.channel)).join(" ");
}

function initialSelection(purposes: readonly ComposerPurposeView[]): ComposerSelection | null {
  const p = purposes.find((x) => x.purpose === "follow_up" && x.enabled) ?? purposes.find((x) => x.enabled);
  const c = p?.channels.find((x) => x.enabled);
  return p && c ? { purpose: p.purpose, channel: c.channel } : null;
}

/** The composer for one person. `options` null means the person is not in this workspace. */
export function composerView(options: ComposeOptions | null, labels: ComposerLabels, back: string): ComposerView | null {
  if (!options) return null;
  const purposes: ComposerPurposeView[] = options.purposes.map((p) => {
    const channels: ComposerChannelView[] = COMPOSER_CHANNELS.map((channel) => {
      const c = p.channels.find((x) => x.channel === channel);
      const allowed = c?.allowed === true;
      return { channel, label: labels.channels[channel] ?? channel, enabled: allowed, reason: allowed ? null : channelReason(c?.reason ?? "no_basis", channel) };
    });
    const enabled = channels.some((c) => c.enabled);
    return { purpose: p.purpose, label: labels.purposes[p.purpose] ?? "Other", enabled, reason: enabled ? null : purposeReason(p.channels), channels };
  });
  const open = purposes.filter((p) => p.enabled).length;
  const name = options.name && options.name.trim() !== "" ? options.name.trim() : null;
  const initial = initialSelection(purposes);
  const firstReason = purposes.find((p) => p.reason)?.reason ?? "";
  return {
    personId: options.personId,
    heading: name ? `Write a message to ${name}` : "Write a message",
    sentence:
      open === 0
        ? `No message can be drafted for them. ${firstReason}`.trim()
        : `${open} of ${purposes.length} kinds of message are open for them, because they agreed to those. Each closed one says why.`,
    canCompose: initial !== null,
    purposes,
    initial,
    action: COMPOSER_ACTION,
    back,
    maxBody: COMPOSER_MAX_BODY,
    maxSubject: COMPOSER_MAX_SUBJECT,
  };
}

// ---- The island's rules ----

/** The channels of a purpose, or none for an unknown one. */
export function channelsFor(view: Pick<ComposerView, "purposes">, purpose: ConsentPurpose): ComposerChannelView[] {
  return view.purposes.find((p) => p.purpose === purpose)?.channels ?? [];
}

/** Choosing a purpose: refused when it is disabled; the channel stays when it is open for the new purpose, else the first open one. */
export function selectPurpose(view: Pick<ComposerView, "purposes">, sel: ComposerSelection, purpose: ConsentPurpose): ComposerSelection {
  const p = view.purposes.find((x) => x.purpose === purpose);
  if (!p || !p.enabled) return sel;
  const keep = p.channels.find((c) => c.channel === sel.channel && c.enabled);
  const first = p.channels.find((c) => c.enabled);
  return { purpose, channel: keep ? keep.channel : (first?.channel ?? sel.channel) };
}

/** Choosing a channel: only one the selected purpose allows. */
export function selectChannel(view: Pick<ComposerView, "purposes">, sel: ComposerSelection, channel: Channel): ComposerSelection {
  return channelsFor(view, sel.purpose).some((c) => c.channel === channel && c.enabled) ? { ...sel, channel } : sel;
}

/** True when the selection is one the view allows. */
export function selectionAllowed(view: Pick<ComposerView, "purposes">, sel: ComposerSelection | null): boolean {
  return sel !== null && channelsFor(view, sel.purpose).some((c) => c.channel === sel.channel && c.enabled);
}

/** The JSON the live check posts: the subject goes only with an email. */
export function checkPayload(personId: string, sel: ComposerSelection, subject: string, body: string): { personId: string; body: string; subject?: string } {
  return sel.channel === "email" && subject.trim() !== "" ? { personId, body, subject } : { personId, body };
}

export interface ComposerLine {
  ok: boolean;
  tone: CheckTone;
  message: string;
  /** The check did not answer: shown muted, and Save stays open (the server checks on Save). */
  pending?: boolean;
}

/** Before the first check: nothing to say yet. */
export const EMPTY_LINE: ComposerLine = { ok: true, tone: "leaf", message: "" };

/** The words under the box from the check's HTTP status and JSON. Anything but a well-formed 200 does not block. */
export function readCheckAnswer(status: number, json: unknown): ComposerLine {
  const o = typeof json === "object" && json !== null ? (json as Record<string, unknown>) : null;
  if (status === 200 && o && typeof o.ok === "boolean" && typeof o.message === "string" && Array.isArray(o.missing)) {
    return { ok: o.ok, tone: o.ok ? "leaf" : "coral", message: o.message };
  }
  return { ok: true, tone: "leaf", message: status === 429 ? CHECK_ERRORS.rate_limited : CHECK_ERRORS.unavailable, pending: true };
}

/** The line when the request itself failed (no network). */
export const UNAVAILABLE_LINE: ComposerLine = { ok: true, tone: "leaf", message: CHECK_ERRORS.unavailable, pending: true };

/** Save is disabled while the selection is not allowed or a number in the text is in no source; `reason` says which. */
export function saveState(view: Pick<ComposerView, "purposes" | "canCompose">, sel: ComposerSelection | null, line: ComposerLine): { disabled: boolean; reason: string | null } {
  if (!view.canCompose || !selectionAllowed(view, sel)) return { disabled: true, reason: "Choose a kind of message and a channel they agreed to." };
  if (!line.ok) return { disabled: true, reason: line.message };
  return { disabled: false, reason: null };
}
