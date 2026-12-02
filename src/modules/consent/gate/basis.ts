// Basis recorder (AC-R36.1, AC-R36.3, AC-R36.4, AC-R36.5, AC-R36.7, AC-R36.13). One row per lawful-basis path.
// Each purpose is fixed by the path, never widened; every receipt is appended to the ledger.
import { now, type WorkspaceContext } from "../../../platform/clock/index.ts";
import type { AppendInput, ConsentLedger, ConsentStore } from "../ledger/index.ts";
import type { ReceiptSigner } from "../receipt/index.ts";
import type { Basis, Channel, ConsentPurpose, Method, PersonalFields, SignedReceipt } from "../types.ts";

const PURPOSES: readonly ConsentPurpose[] = ["follow_up", "marketing_email", "marketing_whatsapp", "event_updates", "admissions_updates"];
const CHANNELS: readonly Channel[] = ["email", "whatsapp"];

interface Common {
  personId: string;
  noticeVersion: string;
  personal: PersonalFields;
}

export interface BasisRecorder {
  /** AC-R36.1: one receipt per ticked purpose and channel, none for anything unticked. */
  recordSelfQr(input: Common & { ticks: { purpose: ConsentPurpose; channel: Channel }[]; evidenceRef?: string }, ctx: WorkspaceContext): Promise<SignedReceipt[]>;
  /** AC-R36.3: voluntary_provision, follow_up only. */
  recordCardGiven(input: Common & { channel: Channel; capturedBy: string }, ctx: WorkspaceContext): Promise<SignedReceipt>;
  /** AC-R36.4: consent, event_updates only, with the staff member and the time. */
  recordStaffVerbal(input: Common & { channel: Channel; capturedBy: string }, ctx: WorkspaceContext): Promise<SignedReceipt>;
  /**
   * CR1-R33.5, demo copies only: the "Record new consent (demo)" button on the Stitch_Board. consent, follow_up, staff_verbal,
   * with the staff member, the time and the note as evidence. Kept apart from recordStaffVerbal, whose purpose stays
   * event_updates (AC-R36.4); the caller (src/views/gate-test.ts) refuses outside a demo copy.
   */
  recordDemoReconsent(input: Common & { channel: Channel; capturedBy: string; note: string }, ctx: WorkspaceContext): Promise<SignedReceipt>;
  /**
   * AC-R38.4, AC-R38.5: a parent or guardian confirmed on their Guardian_Request link. consent, follow_up only (the request asks
   * for admissions follow-ups and nothing else), method guardian_link, the request as evidence, and the guardian's name and
   * relation as the receipt's `guardian` field (hashed like every personal field, AC-R37.12).
   */
  recordGuardianLink(
    input: Common & { channel: Channel; requestId: string; guardian: { name: string; relation: string } },
    ctx: WorkspaceContext,
  ): Promise<SignedReceipt>;
  /** AC-R36.5: "not asked" records nothing. */
  recordNotAsked(): null;
  /** AC-R36.7: voluntary_provision, follow_up, limited to the conversation's channel and subject. */
  recordImportedConversation(
    input: Common & { channel: Channel; conversationRef: string; subject: string; capturedBy: string },
    ctx: WorkspaceContext,
  ): Promise<SignedReceipt>;
  /**
   * AC-R12.4a: a withdrawal of one purpose, as a new event on the person's newest receipt for it, or on `receiptId` when given
   * (OD-B = A, "Withdraw this purpose" on one receipt). The receipt must be the person's and of that purpose.
   */
  recordWithdrawal(input: { personId: string; purpose: ConsentPurpose; actor: string; receiptId?: string }, ctx: WorkspaceContext): Promise<void>;
}

export function createBasisRecorder(deps: { signer: ReceiptSigner; ledger: ConsentLedger; store: ConsentStore; system?: () => Date }): BasisRecorder {
  type Recorded = Common & {
    purpose: ConsentPurpose;
    channel: Channel;
    basis: Basis;
    method: Method;
    capturedBy?: string;
    evidenceRef?: string;
    guardian?: PersonalFields;
  };
  function build(c: Recorded, actor: string, ctx: WorkspaceContext): { receipt: SignedReceipt; input: AppendInput } {
    if (!PURPOSES.includes(c.purpose)) throw new Error("unknown consent purpose");
    if (!CHANNELS.includes(c.channel)) throw new Error("unknown channel");
    if (!c.noticeVersion) throw new Error("notice version is required");
    const receipt = deps.signer.buildAndSign(
      {
        workspaceId: ctx.workspaceId,
        personId: c.personId,
        purpose: c.purpose,
        channel: c.channel,
        basis: c.basis,
        method: c.method,
        noticeVersion: c.noticeVersion,
        capturedBy: c.capturedBy ?? null,
        capturedAt: now(ctx, deps.system),
        evidenceRef: c.evidenceRef ?? null,
        ...(c.guardian ? { guardian: c.guardian } : {}),
        personal: c.personal,
      },
      ctx,
    );
    return { receipt, input: { kind: "granted", actor, receiptId: receipt.id, payloadDigest: receipt.payloadDigest, receipt } };
  }
  async function record(c: Recorded, actor: string, ctx: WorkspaceContext): Promise<SignedReceipt> {
    const { receipt, input } = build(c, actor, ctx);
    await deps.ledger.append(input, ctx);
    return receipt;
  }
  const staff = (id: string): string => {
    if (!id) throw new Error("the staff member is required");
    return `staff:${id}`;
  };

  return {
    async recordSelfQr(input, ctx) {
      const seen = new Set<string>();
      const built: { receipt: SignedReceipt; input: AppendInput }[] = [];
      for (const t of input.ticks) {
        const key = `${t.purpose}|${t.channel}`;
        if (seen.has(key)) continue;
        seen.add(key);
        built.push(build({ ...input, ...t, basis: "consent", method: "self_qr" }, `person:${input.personId}`, ctx));
      }
      // One locked transaction for every receipt: a failure part-way stores none (AC-R36.1).
      if (built.length > 0) await deps.ledger.appendMany(built.map((b) => b.input), ctx);
      return built.map((b) => b.receipt);
    },
    recordCardGiven: async (input, ctx) =>
      record({ ...input, purpose: "follow_up", basis: "voluntary_provision", method: "card_given" }, staff(input.capturedBy), ctx),
    recordStaffVerbal: async (input, ctx) =>
      record({ ...input, purpose: "event_updates", basis: "consent", method: "staff_verbal" }, staff(input.capturedBy), ctx),
    recordDemoReconsent: async ({ note, ...input }, ctx) => {
      if (!note.trim()) throw new Error("a note is required");
      return record({ ...input, purpose: "follow_up", basis: "consent", method: "staff_verbal", evidenceRef: note.trim() }, staff(input.capturedBy), ctx);
    },
    recordGuardianLink: async ({ requestId, guardian, ...input }, ctx) => {
      const name = guardian.name.trim();
      const relation = guardian.relation.trim();
      if (!requestId) throw new Error("the guardian request is required");
      if (!name || !relation) throw new Error("the guardian's name and relation are required");
      return record(
        { ...input, purpose: "follow_up", basis: "consent", method: "guardian_link", evidenceRef: `guardian_request:${requestId}`, guardian: { name, relation } },
        `guardian:${requestId}`,
        ctx,
      );
    },
    recordNotAsked: () => null,
    recordImportedConversation: async (input, ctx) =>
      record(
        {
          ...input,
          purpose: "follow_up",
          basis: "voluntary_provision",
          method: "import_existing_conversation",
          evidenceRef: input.conversationRef,
          personal: { ...input.personal, subject: input.subject },
        },
        staff(input.capturedBy),
        ctx,
      ),
    async recordWithdrawal(input, ctx) {
      const receipts = (await deps.store.receiptsForPerson(ctx.workspaceId, input.personId)).filter((r) => r.purpose === input.purpose);
      const newest =
        input.receiptId !== undefined
          ? receipts.find((r) => r.id === input.receiptId)
          : [...receipts].sort((a, b) => (a.capturedAt < b.capturedAt ? 1 : a.capturedAt > b.capturedAt ? -1 : 0))[0];
      if (!newest) throw new Error("no receipt to withdraw");
      await deps.ledger.append({ kind: "withdrawn", actor: input.actor, receiptId: newest.id, payloadDigest: newest.payloadDigest }, ctx);
    },
  };
}
