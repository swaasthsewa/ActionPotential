// DraftService and withdrawal (AC-R11.2a, AC-R11.2b, AC-R11.3, AC-R11.5, AC-R11.10, AC-R12.4a, AC-R12.4b, AC-R12.4d,
// AC-R36.6, AC-R36.10, AC-R39.1 to AC-R39.4). Every transition into waiting, approved or handed_over calls the Consent_Gate
// first, and any doubt blocks. The code never sends: handOver builds a link for the user's own WhatsApp or mail app.
import { randomUUID } from "node:crypto";
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import type { TxRunner } from "../../platform/tenancy/index.ts";
import type { AuditBy, AuditWriter } from "../../platform/audit/index.ts";
import type { ConsentGate } from "../consent/gate/index.ts";
import type { BasisRecorder } from "../consent/gate/basis.ts";
import type { ConsentStore } from "../consent/ledger/index.ts";
import type { Channel, ConsentPurpose } from "../consent/types.ts";
import { numberEvidence, numbersIn, numbersNotInSources, type OwnNumbers } from "../../platform/ai-gateway/draft-guard.ts";
import type { SourceItem } from "../../platform/ai-gateway/index.ts";
import { ownIdentifiers as contractOwnIdentifiers } from "../../ops/contracts.ts";
import type { DraftOrigin } from "./contracts.ts";

export const PURPOSES: readonly ConsentPurpose[] = ["follow_up", "marketing_email", "marketing_whatsapp", "event_updates", "admissions_updates"];
export const CHANNELS: readonly Channel[] = ["email", "whatsapp"];

/** The Consent_Gate use of a draft's origin (AC-R10.5, CR2-R25.1, CR2-P4). */
export const useOf = (origin?: DraftOrigin): DraftInput["use"] => (origin === "revival" || origin === "guardian" || origin === "campaign" ? origin : undefined);

export type DraftStatus = "waiting" | "approved" | "handed_over" | "blocked" | "skipped";

export interface Draft {
  id: string;
  workspaceId: string;
  personId: string;
  channel: Channel;
  purpose: ConsentPurpose;
  /** Full message text: the editable part, then the footer with the sender, the stop line and the receipt link. */
  body: string;
  /** Email subject. Null for WhatsApp. */
  subject: string | null;
  evidenceRefs: string[];
  status: DraftStatus;
  blockedReason: string | null;
  approvedBy: string | null;
  handedOverAt: string | null;
  createdAt: string;
  /** True when a Simulator port wrote the text (CR1-R14.1). Edits keep it: the draft still started as sample text. */
  simulated: boolean;
  /**
   * CR1-R38.2: the evidence sources the AI_Gateway was given for this draft (framing `context:` and `style:` items left out),
   * so approve, edit and the desk's live check can ground its numbers the way the Gateway's draft guard did. Absent on a draft
   * no Gateway wrote (a fixed demo text, an MCP draft) and on drafts stored before CR-01 phase D: none of their numbers is
   * grounded, so a number in them must be removed before Approve (any doubt blocks).
   */
  sources?: SourceItem[];
  /** CR2-R9.4: where the draft came from (`drafts.origin`, migration 0038). Read back as "manual" for drafts made before it. */
  origin?: DraftOrigin;
  /** The campaign a campaign draft belongs to (`drafts.campaign_id`), or null. */
  campaignId?: string | null;
  /**
   * CR2-R9.1, CR2-P7: when the user said "I sent it" (`drafts.sent_confirmed_at`). Only this counts as sent; `handed_over`
   * means the draft was opened in the user's own WhatsApp or mail app. Null until then.
   */
  sentConfirmedAt?: string | null;
}

/** Audit_Log actions of a Draft (CR1-R3.1, AC-R26.5), named `<entity>.<verb>` like the other audit rows. */
export type DraftAction = "draft.create" | "draft.edit" | "draft.approve" | "draft.skip" | "draft.hand_over" | "draft.block";

/** The audit row a DraftStore write records in the same transaction as the write. */
export interface DraftAudit extends AuditBy {
  action: DraftAction;
}

/**
 * Writes take the audit row they must record: a Postgres adapter inserts it (masked) in the same transaction as the write, and
 * only when the write lands, so a rolled-back or lost write leaves no row.
 */
export interface DraftStore {
  insert(draft: Draft, audit: DraftAudit): Promise<void>;
  get(workspaceId: string, id: string): Promise<Draft | null>;
  save(draft: Draft, audit: DraftAudit): Promise<void>;
  /**
   * Compare-and-set: writes `draft` only if the stored row still has status `expected`, and returns whether it did.
   * A Postgres adapter must use `UPDATE ... WHERE id = $1 AND status = $expected` so a concurrent withdrawal's `blocked`
   * cannot be overwritten by approve, edit, hand over or skip. Withdrawal uses it too, so a hand over that commits
   * first keeps its `handed_over` status and `handedOverAt`. Withdrawal's "kept changing" throw only undoes earlier blocks
   * if `saveIf` runs inside the transaction `TransactionRunner.run` opened, so an adapter must join it. Callers that must not lose a write use `saveIf`, not `save`.
   */
  saveIf(draft: Draft, expected: DraftStatus, audit: DraftAudit): Promise<boolean>;
  forPerson(workspaceId: string, personId: string): Promise<Draft[]>;
}

export interface PersonContact {
  id: string;
  status: "active" | "withdrawn" | "erased";
  /** E.164 with a leading plus, for example +919876543210. */
  phoneE164: string | null;
  email: string | null;
}

export interface PersonDirectory {
  get(workspaceId: string, personId: string): Promise<PersonContact | null>;
  /** Writes one `person.status_change` audit row in the same transaction when the status changes (CR1-R3.2). */
  setStatus(workspaceId: string, personId: string, status: PersonContact["status"], by: AuditBy): Promise<void>;
}

export interface DraftInput {
  personId: string;
  purpose: ConsentPurpose;
  channel: Channel;
  /** The message text without the footer; the service adds the footer. */
  body: string;
  subject?: string;
  evidenceRefs?: string[];
  /** Set by the caller from the AI port that wrote `body` (runWithOrigin); false for text a person wrote (CR1-R14.1). */
  simulated?: boolean;
  /** The sources the AI_Gateway was given for `body`. Framing sources are dropped before storing (numberEvidence). */
  sources?: SourceItem[];
  /** CR2-R9.4: stored as `drafts.origin`; "manual" when absent. */
  origin?: DraftOrigin;
  campaignId?: string;
  /** "revival": the Consent_Gate refuses every minor (AC-R10.5). Set by composeDraft for origin "revival". */
  /** "revival" and "campaign": the Consent_Gate refuses every minor; "guardian": admissions_updates to a confirmed guardian (CR2-R25.1). Set from the origin. */
  use?: "revival" | "guardian" | "campaign";
  /** Names the audit row of the create instead of the service's actor (a signed-in member composing in the Web process). */
  actor?: string;
}

/**
 * The DraftService plus the write composeDraft uses (CR2-P2): `createIfAllowed` stores the draft only when the Consent_Gate
 * allows its purpose and channel at that moment, and otherwise stores nothing and returns the gate's reason.
 */
export interface DraftWriter extends DraftService {
  createIfAllowed(input: DraftInput, ctx: WorkspaceContext): Promise<{ ok: true; draft: Draft } | { ok: false; reason: string }>;
}

export type ApprovalResult = { ok: true; draft: Draft } | { ok: false; draft: Draft; reason: string };

export type HandOver =
  | { ok: true; draft: Draft; link: string; /** Always "handed over", never "sent". */ label: string; policyReminder: string | null }
  | { ok: false; draft: Draft; reason: string };

export const HANDED_OVER_LABEL = "Handed over to your own app, not sent";
export const WHATSAPP_REMINDER = "WhatsApp's own policy expects people to have agreed to be contacted.";
const FOOTER_SEPARATOR = "\n\n---\n";
const WITHDRAW_ATTEMPTS = 3;
const E164 = /^\+[1-9]\d{6,14}$/;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export interface DraftDeps {
  gate: ConsentGate;
  store: DraftStore;
  people: PersonDirectory;
  consent: ConsentStore;
  /** The business or sender name shown in each email (AC-R39.3). */
  senderIdentity(ctx: WorkspaceContext): Promise<string>;
  /** The person's private Receipt_Page link (AC-R12.3). */
  receiptLink(ctx: WorkspaceContext, personId: string): Promise<string>;
  /**
   * Who the audit rows of create, edit, skip, hand over and block name: the signed-in member's id in the Web process, "mcp" for
   * the MCP_Server, "system" for a Worker job (the default). Approve names the approver it is given.
   */
  actor?: string;
  system?: () => Date;
  newId?: () => string;
  /**
   * CR2-R9.3: the business's own phones, emails, GSTIN and SKU codes, which Approve and Save accept without a source. Defaults
   * to `ownIdentifiers` (src/ops/contracts.ts). A failed read counts as no identifiers, so the check stays closed.
   */
  ownIdentifiers?: (workspaceId: string) => Promise<OwnNumbers>;
  /** CR2-R25.2: who an origin "guardian" draft is handed over to (src/modules/guardian/handover.ts guardianHandoverContact). Null or absent: no hand-over. */
  guardianContact?: (ctx: WorkspaceContext, personId: string) => Promise<{ channel: Channel; contact: { kind: "phone" | "email"; value: string } } | null>;
}

export interface DraftService {
  create(input: DraftInput, ctx: WorkspaceContext): Promise<Draft>;
  approve(draftId: string, approvedBy: string, ctx: WorkspaceContext): Promise<ApprovalResult>;
  handOver(draftId: string, ctx: WorkspaceContext): Promise<HandOver>;
  /** Replaces the editable text; the footer is rebuilt, and the draft goes back to waiting after a fresh gate check. */
  edit(draftId: string, input: { body: string; subject?: string }, ctx: WorkspaceContext): Promise<ApprovalResult>;
  skip(draftId: string, ctx: WorkspaceContext): Promise<Draft>;
}

/** "2 Dec at 14:05" in India time, for the plain blocked reason (AC-R11.6). */
export function formatWhen(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${p("day")} ${p("month")} at ${p("hour")}:${p("minute")}`;
}

export const withdrawnReason = (at: Date): string => `Withdrawn on ${formatWhen(at)} through their receipt link`;

export function stopLine(link: string): string {
  return `To stop further messages, open your receipt and withdraw: ${link}`;
}

function footerFor(args: { channel: Channel; identity: string; link: string; firstStaffVerbal: boolean }): string {
  const lines: string[] = [];
  if (args.channel === "email") lines.push(`Sent by ${args.identity}.`);
  if (args.firstStaffVerbal) lines.push(`You agreed to hear from us when we spoke. Your signed receipt: ${args.link}`);
  lines.push(stopLine(args.link));
  return lines.join("\n");
}

/**
 * Removes the footer the service generated. An exact tail goes first. Otherwise trailing lines that equal a generated
 * footer line (and the blank lines and `---` separator around them) go, so a retyped footer is not followed by a second one.
 * User text after a `---` line is kept.
 */
const stripFooter = (text: string, footer: string): string => {
  const tail = `${FOOTER_SEPARATOR}${footer}`;
  if (text.endsWith(tail)) return text.slice(0, -tail.length).trimEnd();
  const footerLines = new Set(footer.split("\n").map((l) => l.trim()));
  const lines = text.trimEnd().split("\n");
  let removed = false;
  while (lines.length > 0) {
    const last = lines[lines.length - 1].trim();
    if (footerLines.has(last) && last !== "") removed = true;
    else if (!(removed && last === "")) break;
    lines.pop();
  }
  if (removed && lines.length > 0 && lines[lines.length - 1].trim() === "---") lines.pop();
  return (removed ? lines.join("\n") : text).trimEnd();
};
export const CHANGED_REASON = "This draft changed while you were working on it. Reload it and try again.";

/**
 * CR1-R38.2: why approve or edit refused. Fixed words, so the desk can map it to a fixed `?error=` code; the numbers
 * themselves are shown by the desk's own check, never carried in a URL.
 */
export const UNGROUNDED_REASON = "Blocked: a number in this message is not in any source. Remove it or confirm it from a source.";

/** The editable part of a stored body: the text before the generated footer, whose receipt link may itself hold digits. */
export function editableText(body: string): string {
  const i = body.lastIndexOf(FOOTER_SEPARATOR);
  return i >= 0 ? body.slice(0, i) : body;
}

/**
 * The text an edit of `draft` would keep: `body` without a pasted or retyped footer, by the same rule `edit` uses. The desk's
 * live check runs on this, so it judges exactly what Save would store.
 */
export function textAfterEdit(draft: Pick<Draft, "body">, body: string): string {
  const i = draft.body.lastIndexOf(FOOTER_SEPARATOR);
  return i >= 0 ? stripFooter(body, draft.body.slice(i + FOOTER_SEPARATOR.length)) : body.trimEnd();
}

/** The result of the number rule on a draft text (CR1-R38.2): the grounded numbers and the ones no source holds, in order. */
export interface NumberCheck {
  ok: boolean;
  /** Numbers of the text that a source holds, each once. */
  matched: string[];
  /** Numbers of the text that no source holds, each once. */
  missing: string[];
}

const unique = (xs: string[]): string[] => [...new Set(xs)];

/**
 * The draft guard's number rule on `text` against a draft's stored sources: the same numbersNotInSources the AI_Gateway ran
 * when the draft was written. A number passes only as a whole number, after Indian digits are read as ASCII digits, in a source
 * or in the business's own identifiers `own` (CR2-R9.3, CR2-P3). A draft without stored sources grounds nothing (fail closed).
 */
export function checkNumbers(text: string, sources: readonly SourceItem[] | undefined, own?: OwnNumbers): NumberCheck {
  const evidence = numberEvidence(sources ?? []);
  const missing = unique(numbersNotInSources(text, evidence, own));
  const matched = unique(numbersIn(text)).filter((n) => !missing.includes(n));
  return { ok: missing.length === 0, matched, missing };
}

/** wa.me wants the number as digits only, so the plus of the E.164 form is dropped. */
export function whatsappLink(phoneE164: string, text: string): string {
  if (!E164.test(phoneE164)) throw new Error("the WhatsApp number is not a valid E.164 number");
  return `https://wa.me/${phoneE164.slice(1)}?text=${encodeURIComponent(text)}`;
}

export function mailtoLink(email: string, subject: string, text: string): string {
  if (!EMAIL.test(email)) throw new Error("the email address is not valid");
  return `mailto:${encodeURIComponent(email).replace(/%40/g, "@")}?subject=${encodeURIComponent(subject.replace(/[\r\n]+/g, " "))}&body=${encodeURIComponent(text)}`;
}

export function createDraftService(deps: DraftDeps): DraftWriter {
  const newId = deps.newId ?? randomUUID;
  const actor = deps.actor ?? "system";
  const by = (action: DraftAction, ctx: WorkspaceContext, who: string = actor): DraftAudit => ({ actor: who, ctx, action });
  const readOwn = deps.ownIdentifiers ?? contractOwnIdentifiers;
  /** The own identifiers, or none when they cannot be read: fewer accepted numbers is the closed side. */
  const own = async (ws: string): Promise<OwnNumbers | undefined> => {
    try {
      return await readOwn(ws);
    } catch {
      return undefined;
    }
  };

  /** Gate call that fails closed. A revival draft asks with use "revival", so a minor is refused under any receipt. */
  async function decide(
    draft: Pick<Draft, "personId" | "purpose" | "channel"> & { use?: DraftInput["use"]; origin?: DraftOrigin },
    ctx: WorkspaceContext,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    const use = draft.use ?? useOf(draft.origin);
    try {
      const d = await deps.gate.allow({ personId: draft.personId, purpose: draft.purpose, channel: draft.channel, ...(use ? { use } : {}) }, ctx);
      return d.allowed ? { ok: true } : { ok: false, reason: d.reason || "consent could not be checked" };
    } catch {
      return { ok: false, reason: "consent could not be checked" };
    }
  }

  async function load(id: string, ctx: WorkspaceContext): Promise<Draft> {
    const d = await deps.store.get(ctx.workspaceId, id);
    if (!d) throw new Error("draft not found");
    return d;
  }

  /** Writes `next` only if the row still has the status we read. On a lost race returns the current row instead. */
  const commit = async (prev: Draft, next: Draft, audit: DraftAudit): Promise<{ ok: true; draft: Draft } | { ok: false; draft: Draft }> => {
    if (await deps.store.saveIf(next, prev.status, audit)) return { ok: true, draft: next };
    return { ok: false, draft: await load(prev.id, audit.ctx) };
  };

  /** Blocks the draft. On a lost race the draft is whatever won, so the reason says it changed instead of repeating the gate's. */
  const block = async (draft: Draft, reason: string, ctx: WorkspaceContext): Promise<{ ok: false; draft: Draft; reason: string }> => {
    const r = await commit(draft, { ...draft, status: "blocked", blockedReason: reason }, by("draft.block", ctx));
    return { ok: false, draft: r.draft, reason: r.ok ? reason : CHANGED_REASON };
  };

  const needsOpen = (d: Draft, allowed: DraftStatus[], what: string): void => {
    if (!allowed.includes(d.status)) throw new Error(`a ${d.status} draft cannot be ${what}`);
  };

  /** Builds the draft `create` and `createIfAllowed` store: its footer, subject and the gate's verdict at this moment. */
  async function prepare(input: DraftInput, ctx: WorkspaceContext): Promise<{ draft: Draft; allowed: boolean }> {
    if (!input?.personId) throw new Error("a draft is addressed to one person");
    if (!CHANNELS.includes(input.channel)) throw new Error("drafts use WhatsApp or email only");
    if (!PURPOSES.includes(input.purpose)) throw new Error("unknown consent purpose");
    if (!input.body?.trim()) throw new Error("the draft needs some text");
    const person = await deps.people.get(ctx.workspaceId, input.personId);
    if (!person) throw new Error("person not found");

    // One after another: inside a caller's workspace transaction these share one connection, which runs one query at a time.
    const identity = await deps.senderIdentity(ctx);
    const link = await deps.receiptLink(ctx, input.personId);
    const earlier = await deps.store.forPerson(ctx.workspaceId, input.personId);
    const receipts = await deps.consent.receiptsForPerson(ctx.workspaceId, input.personId);
    const firstStaffVerbal = earlier.length === 0 && receipts.some((r) => r.method === "staff_verbal");
    const footer = footerFor({ channel: input.channel, identity, link, firstStaffVerbal });
    const verdict = person.status === "erased" ? { ok: false as const, reason: "This person's details were erased" } : await decide(input, ctx);
    const draft: Draft = {
      id: newId(),
      workspaceId: ctx.workspaceId,
      personId: input.personId,
      channel: input.channel,
      purpose: input.purpose,
      body: `${stripFooter(input.body, footer)}${FOOTER_SEPARATOR}${footer}`,
      subject: input.channel === "email" ? (input.subject?.trim() || `A note from ${identity}`) : null,
      evidenceRefs: input.evidenceRefs ?? [],
      status: verdict.ok ? "waiting" : "blocked",
      blockedReason: verdict.ok ? null : verdict.reason,
      approvedBy: null,
      handedOverAt: null,
      createdAt: now(ctx, deps.system).toISOString(),
      simulated: input.simulated === true,
      ...(input.sources ? { sources: numberEvidence(input.sources).map((x) => ({ id: x.id, text: x.text })) } : {}),
      origin: input.origin ?? "manual",
      campaignId: input.campaignId ?? null,
      sentConfirmedAt: null,
    };
    return { draft, allowed: verdict.ok };
  }

  return {
    async create(input, ctx) {
      const { draft } = await prepare(input, ctx);
      await deps.store.insert(draft, by("draft.create", ctx, input.actor ?? actor));
      return draft;
    },

    async createIfAllowed(input, ctx) {
      const { draft, allowed } = await prepare(input, ctx);
      // CR2-P2: a draft exists only if the gate allowed its own purpose and channel at creation, so a refusal stores nothing.
      if (!allowed) return { ok: false, reason: draft.blockedReason ?? "consent could not be checked" };
      await deps.store.insert(draft, by("draft.create", ctx, input.actor ?? actor));
      return { ok: true, draft };
    },

    async approve(draftId, approvedBy, ctx) {
      if (!approvedBy) throw new Error("the approver is required");
      const draft = await load(draftId, ctx);
      needsOpen(draft, ["waiting"], "approved");
      // CR1-R38.2: the server applies the number rule again, so a client without script cannot approve an ungrounded number.
      // The draft stays waiting: removing the number and saving is enough.
      if (!checkNumbers(editableText(draft.body), draft.sources, await own(ctx.workspaceId)).ok) return { ok: false, draft, reason: UNGROUNDED_REASON };
      const v = await decide(draft, ctx);
      if (!v.ok) return block(draft, v.reason, ctx);
      const r = await commit(draft, { ...draft, status: "approved", approvedBy }, by("draft.approve", ctx, approvedBy));
      return r.ok ? r : { ok: false, draft: r.draft, reason: CHANGED_REASON };
    },

    async handOver(draftId, ctx) {
      const draft = await load(draftId, ctx);
      needsOpen(draft, ["approved"], "handed over");
      const v = await decide(draft, ctx);
      if (!v.ok) return block(draft, v.reason, ctx);
      let link: string;
      if (draft.origin === "guardian") {
        // CR2-R25.2: the guardian's own contact, never the minor's (a minor has none on file, CR2-P5).
        const target = deps.guardianContact ? await deps.guardianContact(ctx, draft.personId) : null;
        if (!target || target.channel !== draft.channel) throw new Error("no guardian contact on file for this channel");
        link = target.contact.kind === "phone" ? whatsappLink(target.contact.value, draft.body) : mailtoLink(target.contact.value, draft.subject ?? "", draft.body);
      } else {
        const person = await deps.people.get(ctx.workspaceId, draft.personId);
        if (!person) throw new Error("person not found");
        if (draft.channel === "whatsapp") {
          if (!person.phoneE164) throw new Error("no WhatsApp number on file");
          link = whatsappLink(person.phoneE164, draft.body);
        } else {
          if (!person.email) throw new Error("no email address on file");
          link = mailtoLink(person.email, draft.subject ?? "", draft.body);
        }
      }
      // Nothing is sent: the link opens the user's own app. We only record that it was handed over.
      const next: Draft = { ...draft, status: "handed_over", handedOverAt: now(ctx, deps.system).toISOString() };
      const r = await commit(draft, next, by("draft.hand_over", ctx));
      if (!r.ok) return { ok: false, draft: r.draft, reason: CHANGED_REASON };
      return { ok: true, draft: next, link, label: HANDED_OVER_LABEL, policyReminder: draft.channel === "whatsapp" ? WHATSAPP_REMINDER : null };
    },

    async edit(draftId, input, ctx) {
      if (!input?.body?.trim()) throw new Error("the draft needs some text");
      const draft = await load(draftId, ctx);
      needsOpen(draft, ["waiting", "approved"], "edited");
      const v = await decide(draft, ctx);
      if (!v.ok) return block(draft, v.reason, ctx);
      const i = draft.body.lastIndexOf(FOOTER_SEPARATOR);
      const footer = i >= 0 ? draft.body.slice(i + FOOTER_SEPARATOR.length) : stopLine(await deps.receiptLink(ctx, draft.personId));
      const text = stripFooter(input.body, footer);
      // CR1-R38.2: an edit may not add a number no source holds. Nothing is saved, so the stored draft stays approvable.
      if (!checkNumbers(text, draft.sources, await own(ctx.workspaceId)).ok) return { ok: false, draft, reason: UNGROUNDED_REASON };
      const next: Draft = {
        ...draft,
        body: `${text}${FOOTER_SEPARATOR}${footer}`,
        subject: draft.channel === "email" ? (input.subject?.trim() || draft.subject) : null,
        status: "waiting",
        approvedBy: null,
      };
      const r = await commit(draft, next, by("draft.edit", ctx));
      return r.ok ? r : { ok: false, draft: r.draft, reason: CHANGED_REASON };
    },

    async skip(draftId, ctx) {
      const draft = await load(draftId, ctx);
      needsOpen(draft, ["waiting", "approved"], "skipped");
      const r = await commit(draft, { ...draft, status: "skipped" }, by("draft.skip", ctx));
      if (!r.ok) throw new Error(CHANGED_REASON);
      return r.draft;
    },
  };
}

export interface WithdrawalDeps {
  recorder: BasisRecorder;
  consent: ConsentStore;
  store: DraftStore;
  people: PersonDirectory;
  tx: TxRunner;
  /** Writes the `person.withdraw` audit row inside the withdrawal transaction (CR1-R3.2). */
  audit: AuditWriter;
  system?: () => Date;
}

export interface WithdrawalResult {
  /** Purposes for which a withdrawn event was appended. */
  withdrawn: ConsentPurpose[];
  blockedDraftIds: string[];
  /** Drafts a hand over reached first. They stay `handed_over` with their `handedOverAt`. */
  handedOverDraftIds: string[];
  at: string;
}

export interface WithdrawalService {
  /**
   * `receiptId` (OD-B = A, "Withdraw this purpose"): record the withdrawal on that receipt, which must be the person's and of
   * `purpose`. The Consent_Gate still treats it as a withdrawal of the purpose on every channel, the safe side.
   */
  withdraw(input: { personId: string; purpose: ConsentPurpose | "all"; actor: string; receiptId?: string }, ctx: WorkspaceContext): Promise<WithdrawalResult>;
}

/**
 * AC-R12.4a, AC-R12.4b: one transaction appends a `withdrawn` event per purpose, blocks every waiting or approved draft
 * for those purposes and, for "all", sets the Person's status. New drafts then block through the Consent_Gate (AC-R12.4d).
 */
export function createWithdrawalService(deps: WithdrawalDeps): WithdrawalService {
  return {
    async withdraw(input, ctx) {
      if (!input?.personId) throw new Error("a person is required");
      if (input.purpose !== "all" && !PURPOSES.includes(input.purpose)) throw new Error("unknown consent purpose");
      if (input.receiptId !== undefined && input.purpose === "all") throw new Error("a receipt withdrawal names its purpose");
      return deps.tx.run(ctx.workspaceId, async () => {
        const at = now(ctx, deps.system);
        const receipts = await deps.consent.receiptsForPerson(ctx.workspaceId, input.personId);
        if (input.receiptId !== undefined && !receipts.some((r) => r.id === input.receiptId && r.purpose === input.purpose)) {
          throw new Error("that receipt is not this person's receipt for the purpose");
        }
        const held = new Set(receipts.map((r) => r.purpose));
        const targets = input.purpose === "all" ? PURPOSES.filter((p) => held.has(p)) : [input.purpose];
        const withdrawn: ConsentPurpose[] = [];
        for (const purpose of targets) {
          // A purpose with no receipt has nothing to record, but its drafts are still blocked below.
          if (!held.has(purpose)) continue;
          await deps.recorder.recordWithdrawal({ personId: input.personId, purpose, actor: input.actor, ...(input.receiptId !== undefined ? { receiptId: input.receiptId } : {}) }, ctx);
          withdrawn.push(purpose);
        }
        const reason = withdrawnReason(at);
        const blockAudit: DraftAudit = { actor: input.actor, ctx, action: "draft.block" };
        const blockedDraftIds: string[] = [];
        const handedOverDraftIds: string[] = [];
        const inScope = (d: Draft): boolean => input.purpose === "all" || d.purpose === input.purpose;
        for (const first of await deps.store.forPerson(ctx.workspaceId, input.personId)) {
          if (!inScope(first)) continue;
          // Compare-and-set on the status we saw; on a lost race re-read and decide again, a bounded number of times.
          let d: Draft | null = first;
          for (let attempt = 0; d && attempt < WITHDRAW_ATTEMPTS; attempt++) {
            if (d.status === "handed_over") {
              handedOverDraftIds.push(d.id);
              d = null;
            } else if (d.status !== "waiting" && d.status !== "approved") {
              d = null;
            } else if (await deps.store.saveIf({ ...d, status: "blocked", blockedReason: reason }, d.status, blockAudit)) {
              blockedDraftIds.push(d.id);
              d = null;
            } else {
              d = await deps.store.get(ctx.workspaceId, d.id);
              if (d && attempt === WITHDRAW_ATTEMPTS - 1) {
                if (d.status === "handed_over") handedOverDraftIds.push(d.id);
                else if (d.status === "waiting" || d.status === "approved") {
                  throw new Error("a draft kept changing during withdrawal; try again");
                }
              }
            }
          }
        }
        if (input.purpose === "all") await deps.people.setStatus(ctx.workspaceId, input.personId, "withdrawn", { actor: input.actor, ctx });
        // One row for the withdrawal itself; each blocked draft and the status change above wrote their own.
        await deps.audit(
          {
            actor: input.actor,
            action: "person.withdraw",
            entity: "person",
            entityId: input.personId,
            after: { purpose: input.purpose, ...(input.receiptId !== undefined ? { receipt: input.receiptId } : {}), withdrawn, blocked_drafts: blockedDraftIds, handed_over_drafts: handedOverDraftIds },
          },
          ctx,
        );
        return { withdrawn, blockedDraftIds, handedOverDraftIds, at: at.toISOString() };
      });
    },
  };
}
