// DraftService and withdrawal (AC-R11.2a, AC-R11.2b, AC-R11.3, AC-R11.5, AC-R11.10, AC-R12.4a, AC-R12.4b, AC-R12.4d,
// AC-R36.6, AC-R36.10, AC-R39.1 to AC-R39.4). Every transition into waiting, approved or handed_over calls the Consent_Gate
// first, and any doubt blocks. The code never sends: handOver builds a link for the user's own WhatsApp or mail app.
import { randomUUID } from "node:crypto";
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import type { TxRunner } from "../../platform/tenancy/index.ts";
import type { ConsentGate } from "../consent/gate/index.ts";
import type { BasisRecorder } from "../consent/gate/basis.ts";
import type { ConsentStore } from "../consent/ledger/index.ts";
import type { Channel, ConsentPurpose } from "../consent/types.ts";

export const PURPOSES: readonly ConsentPurpose[] = ["follow_up", "marketing_email", "marketing_whatsapp", "event_updates", "admissions_updates"];
export const CHANNELS: readonly Channel[] = ["email", "whatsapp"];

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
}

export interface DraftStore {
  insert(draft: Draft): Promise<void>;
  get(workspaceId: string, id: string): Promise<Draft | null>;
  save(draft: Draft): Promise<void>;
  /**
   * Compare-and-set: writes `draft` only if the stored row still has status `expected`, and returns whether it did.
   * A Postgres adapter must use `UPDATE ... WHERE id = $1 AND status = $expected` so a concurrent withdrawal's `blocked`
   * cannot be overwritten by approve, edit, hand over or skip.
   */
  saveIf(draft: Draft, expected: DraftStatus): Promise<boolean>;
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
  setStatus(workspaceId: string, personId: string, status: PersonContact["status"]): Promise<void>;
}

export interface DraftInput {
  personId: string;
  purpose: ConsentPurpose;
  channel: Channel;
  /** The message text without the footer; the service adds the footer. */
  body: string;
  subject?: string;
  evidenceRefs?: string[];
}

export type ApprovalResult = { ok: true; draft: Draft } | { ok: false; draft: Draft; reason: string };

export type HandOver =
  | { ok: true; draft: Draft; link: string; /** Always "handed over", never "sent". */ label: string; policyReminder: string | null }
  | { ok: false; draft: Draft; reason: string };

export const HANDED_OVER_LABEL = "Handed over to your own app, not sent";
export const WHATSAPP_REMINDER = "WhatsApp's own policy expects people to have agreed to be contacted.";
const FOOTER_SEPARATOR = "\n\n---\n";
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
  system?: () => Date;
  newId?: () => string;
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

/** Removes only the exact footer the service generated, so user text after a `---` line is kept. */
const stripFooter = (text: string, footer: string): string => {
  const tail = `${FOOTER_SEPARATOR}${footer}`;
  return (text.endsWith(tail) ? text.slice(0, -tail.length) : text).trimEnd();
};
export const CHANGED_REASON = "This draft changed while you were working on it. Reload it and try again.";

/** wa.me wants the number as digits only, so the plus of the E.164 form is dropped. */
export function whatsappLink(phoneE164: string, text: string): string {
  if (!E164.test(phoneE164)) throw new Error("the WhatsApp number is not a valid E.164 number");
  return `https://wa.me/${phoneE164.slice(1)}?text=${encodeURIComponent(text)}`;
}

export function mailtoLink(email: string, subject: string, text: string): string {
  if (!EMAIL.test(email)) throw new Error("the email address is not valid");
  return `mailto:${encodeURIComponent(email).replace(/%40/g, "@")}?subject=${encodeURIComponent(subject.replace(/[\r\n]+/g, " "))}&body=${encodeURIComponent(text)}`;
}

export function createDraftService(deps: DraftDeps): DraftService {
  const newId = deps.newId ?? randomUUID;

  /** Gate call that fails closed. */
  async function decide(draft: Pick<Draft, "personId" | "purpose" | "channel">, ctx: WorkspaceContext): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
      const d = await deps.gate.allow({ personId: draft.personId, purpose: draft.purpose, channel: draft.channel }, ctx);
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
  const commit = async (prev: Draft, next: Draft, ctx: WorkspaceContext): Promise<{ ok: true; draft: Draft } | { ok: false; draft: Draft }> => {
    if (await deps.store.saveIf(next, prev.status)) return { ok: true, draft: next };
    return { ok: false, draft: await load(prev.id, ctx) };
  };

  const block = async (draft: Draft, reason: string, ctx: WorkspaceContext): Promise<Draft> => {
    const r = await commit(draft, { ...draft, status: "blocked", blockedReason: reason }, ctx);
    return r.draft;
  };

  const needsOpen = (d: Draft, allowed: DraftStatus[], what: string): void => {
    if (!allowed.includes(d.status)) throw new Error(`a ${d.status} draft cannot be ${what}`);
  };

  return {
    async create(input, ctx) {
      if (!input?.personId) throw new Error("a draft is addressed to one person");
      if (!CHANNELS.includes(input.channel)) throw new Error("drafts use WhatsApp or email only");
      if (!PURPOSES.includes(input.purpose)) throw new Error("unknown consent purpose");
      if (!input.body?.trim()) throw new Error("the draft needs some text");
      const person = await deps.people.get(ctx.workspaceId, input.personId);
      if (!person) throw new Error("person not found");

      const [identity, link, earlier, receipts] = await Promise.all([
        deps.senderIdentity(ctx),
        deps.receiptLink(ctx, input.personId),
        deps.store.forPerson(ctx.workspaceId, input.personId),
        deps.consent.receiptsForPerson(ctx.workspaceId, input.personId),
      ]);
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
      };
      await deps.store.insert(draft);
      return draft;
    },

    async approve(draftId, approvedBy, ctx) {
      if (!approvedBy) throw new Error("the approver is required");
      const draft = await load(draftId, ctx);
      needsOpen(draft, ["waiting"], "approved");
      const v = await decide(draft, ctx);
      if (!v.ok) return { ok: false, draft: await block(draft, v.reason, ctx), reason: v.reason };
      const r = await commit(draft, { ...draft, status: "approved", approvedBy }, ctx);
      return r.ok ? r : { ok: false, draft: r.draft, reason: CHANGED_REASON };
    },

    async handOver(draftId, ctx) {
      const draft = await load(draftId, ctx);
      needsOpen(draft, ["approved"], "handed over");
      const v = await decide(draft, ctx);
      if (!v.ok) return { ok: false, draft: await block(draft, v.reason, ctx), reason: v.reason };
      const person = await deps.people.get(ctx.workspaceId, draft.personId);
      if (!person) throw new Error("person not found");
      let link: string;
      if (draft.channel === "whatsapp") {
        if (!person.phoneE164) throw new Error("no WhatsApp number on file");
        link = whatsappLink(person.phoneE164, draft.body);
      } else {
        if (!person.email) throw new Error("no email address on file");
        link = mailtoLink(person.email, draft.subject ?? "", draft.body);
      }
      // Nothing is sent: the link opens the user's own app. We only record that it was handed over.
      const next: Draft = { ...draft, status: "handed_over", handedOverAt: now(ctx, deps.system).toISOString() };
      const r = await commit(draft, next, ctx);
      if (!r.ok) return { ok: false, draft: r.draft, reason: CHANGED_REASON };
      return { ok: true, draft: next, link, label: HANDED_OVER_LABEL, policyReminder: draft.channel === "whatsapp" ? WHATSAPP_REMINDER : null };
    },

    async edit(draftId, input, ctx) {
      if (!input?.body?.trim()) throw new Error("the draft needs some text");
      const draft = await load(draftId, ctx);
      needsOpen(draft, ["waiting", "approved"], "edited");
      const v = await decide(draft, ctx);
      if (!v.ok) return { ok: false, draft: await block(draft, v.reason, ctx), reason: v.reason };
      const i = draft.body.lastIndexOf(FOOTER_SEPARATOR);
      const footer = i >= 0 ? draft.body.slice(i + FOOTER_SEPARATOR.length) : stopLine(await deps.receiptLink(ctx, draft.personId));
      const next: Draft = {
        ...draft,
        body: `${stripFooter(input.body, footer)}${FOOTER_SEPARATOR}${footer}`,
        subject: draft.channel === "email" ? (input.subject?.trim() || draft.subject) : null,
        status: "waiting",
        approvedBy: null,
      };
      const r = await commit(draft, next, ctx);
      return r.ok ? r : { ok: false, draft: r.draft, reason: CHANGED_REASON };
    },

    async skip(draftId, ctx) {
      const draft = await load(draftId, ctx);
      needsOpen(draft, ["waiting", "approved"], "skipped");
      const r = await commit(draft, { ...draft, status: "skipped" }, ctx);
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
  system?: () => Date;
}

export interface WithdrawalResult {
  /** Purposes for which a withdrawn event was appended. */
  withdrawn: ConsentPurpose[];
  blockedDraftIds: string[];
  at: string;
}

export interface WithdrawalService {
  withdraw(input: { personId: string; purpose: ConsentPurpose | "all"; actor: string }, ctx: WorkspaceContext): Promise<WithdrawalResult>;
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
      return deps.tx.run(ctx.workspaceId, async () => {
        const at = now(ctx, deps.system);
        const receipts = await deps.consent.receiptsForPerson(ctx.workspaceId, input.personId);
        const held = new Set(receipts.map((r) => r.purpose));
        const targets = input.purpose === "all" ? PURPOSES.filter((p) => held.has(p)) : [input.purpose];
        const withdrawn: ConsentPurpose[] = [];
        for (const purpose of targets) {
          // A purpose with no receipt has nothing to record, but its drafts are still blocked below.
          if (!held.has(purpose)) continue;
          await deps.recorder.recordWithdrawal({ personId: input.personId, purpose, actor: input.actor }, ctx);
          withdrawn.push(purpose);
        }
        const reason = withdrawnReason(at);
        const blockedDraftIds: string[] = [];
        for (const d of await deps.store.forPerson(ctx.workspaceId, input.personId)) {
          if ((d.status === "waiting" || d.status === "approved") && (input.purpose === "all" || d.purpose === input.purpose)) {
            await deps.store.save({ ...d, status: "blocked", blockedReason: reason });
            blockedDraftIds.push(d.id);
          }
        }
        if (input.purpose === "all") await deps.people.setStatus(ctx.workspaceId, input.personId, "withdrawn");
        return { withdrawn, blockedDraftIds, at: at.toISOString() };
      });
    },
  };
}
