// Postgres side of the Stitch_Board's gate test (CR-01 task 25.3, CR1-R33.5). Demo copies only: gateTestAction
// (src/views/gate-test.ts) asks isDemo first. Built on one createPgTx (the route passes workspaceTx()), so each action is one
// workspace transaction: the withdrawal events, the blocked drafts and their audit rows, or the new receipt and its audit row,
// commit together or not at all. The same services as real use: the withdrawal service of the Receipt_Page and the basis
// recorder that signs every receipt and appends it to the ledger.
import type { WorkspaceContext } from "../platform/clock/index.ts";
import type { KeyService } from "../platform/keys/index.ts";
import type { PgTx } from "../platform/tenancy/pg-tx.ts";
import { withWorkspace } from "../platform/tenancy/index.ts";
import { createPgAuditWriter, recordAudit } from "../platform/audit/index.ts";
import { createBasisRecorder } from "../modules/consent/gate/basis.ts";
import { createLedger, type ConsentStore } from "../modules/consent/ledger/index.ts";
import { createPgConsentStore } from "../modules/consent/ledger/pg-store.ts";
import { createReceiptSigner } from "../modules/consent/receipt/index.ts";
import type { Channel, ConsentPurpose } from "../modules/consent/types.ts";
import { isDemoCopy } from "../modules/demo/pg-store.ts";
import { createWithdrawalService } from "../modules/drafts/index.ts";
import { createPgDraftStore } from "../modules/drafts/pg-store.ts";
import { createPgPersonDirectory } from "../modules/identity/pg-store.ts";
import { loadBusiness } from "./public-store.ts";
import { DEMO_RECONSENT_NOTE, type BlockResult, type GateTestDeps, type RestoreResult } from "./gate-test.ts";

/** Purposes with a receipt still in force: granted after the purpose's newest withdrawal (the Consent_Gate's rule). */
export async function livePurposes(consent: ConsentStore, ws: string, personId: string): Promise<ConsentPurpose[]> {
  const receipts = await consent.receiptsForPerson(ws, personId);
  if (receipts.length === 0) return [];
  const events = await consent.eventsForReceipts(ws, receipts.map((r) => r.id));
  const out = new Set<ConsentPurpose>();
  for (const purpose of new Set(receipts.map((r) => r.purpose))) {
    const ids = new Set(receipts.filter((r) => r.purpose === purpose).map((r) => r.id));
    const withdrawnAt = Math.max(0, ...events.filter((e) => ids.has(e.receiptId) && e.kind === "withdrawn").map((e) => e.seq));
    if (events.some((e) => ids.has(e.receiptId) && e.kind === "granted" && e.seq > withdrawnAt)) out.add(purpose);
  }
  return [...out].sort();
}

export function createGateTestDeps(tx: PgTx, keys: KeyService, ctx: WorkspaceContext, memberId: string): GateTestDeps {
  const ws = ctx.workspaceId;
  const consent = createPgConsentStore(tx.client);
  const people = createPgPersonDirectory(tx.client);
  const ledger = createLedger({ store: consent });
  const recorderFor = (signingKeyId: string) => createBasisRecorder({ signer: createReceiptSigner({ keys, signingKeyId }), ledger, store: consent });
  const actor = `staff:${memberId}`;
  return {
    isDemo: () => isDemoCopy(tx.client, ws),

    block: (personId) =>
      tx.runner.run(ws, async (): Promise<BlockResult> => {
        const purposes = await livePurposes(consent, ws, personId);
        if (purposes.length === 0) return "nothing";
        // Withdrawals are not signed, so the recorder's key id is never used (as in publicDeps in src/web-data.ts).
        const withdrawal = createWithdrawalService({
          recorder: recorderFor("withdrawal"),
          consent,
          store: createPgDraftStore(tx.client),
          people,
          tx: tx.runner,
          audit: createPgAuditWriter(tx.client),
        });
        for (const purpose of purposes) await withdrawal.withdraw({ personId, purpose, actor }, ctx);
        return "done";
      }),

    restore: (personId) =>
      tx.runner.run(ws, async (): Promise<RestoreResult> => {
        if ((await livePurposes(consent, ws, personId)).includes("follow_up")) return "open";
        const contact = await people.get(ws, personId);
        const channels: { channel: Channel; personal: Record<string, string> }[] = [];
        if (contact?.phoneE164) channels.push({ channel: "whatsapp", personal: { phone: contact.phoneE164 } });
        if (contact?.email) channels.push({ channel: "email", personal: { email: contact.email } });
        if (!contact || contact.status !== "active" || channels.length === 0) return "no_contact";
        const business = await loadBusiness(tx.client, ws);
        if (!business) throw new Error("workspace not found");
        const recorder = recorderFor(business.signingKeyId);
        const last = (await consent.receiptsForPerson(ws, personId)).at(-1);
        const noticeVersion = last?.noticeVersion ?? "demo";
        for (const c of channels) {
          await recorder.recordDemoReconsent({ personId, noticeVersion, personal: c.personal, channel: c.channel, capturedBy: memberId, note: DEMO_RECONSENT_NOTE }, ctx);
        }
        await withWorkspace(tx.client, ws, (t) =>
          recordAudit(t, ctx, {
            actor: memberId,
            action: "consent.demo_reconsent",
            entity: "person",
            entityId: personId,
            before: { follow_up: "withdrawn or missing" },
            after: { purpose: "follow_up", method: "staff_verbal", channels: channels.map((c) => c.channel), demo: true },
          }),
        );
        return "done";
      }),
  };
}
