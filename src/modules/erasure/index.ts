// Erasure and person export (original tasks 35.1 and 35.2; AC-R12.7, AC-R26.3, AC-R40.4 to AC-R40.8; CR1-R42; OD-K = A).
// Owner only in the app layer: eraseAsOwner and exportPerson refuse a staff member with the reason. The database side is
// erase_person() (migration 0025). One transaction per erasure:
//   1. erase_person deletes the person's data and nulls the receipts' personal columns and salts (digest and signature kept);
//   2. the ledger appends one `erased` Consent_Event per receipt, so the chain continues (AC-R40.6);
//   3. open erasure requests for the person are completed, each with its audit row;
//   4. a new Ledger_Checkpoint signs the new head (AC-R12.8, AC-R40.6).
// A failure anywhere rolls all of it back. In a demo copy the receipt page runs the same erasure at once (eraseInDemoCopy); in a
// real workspace it records a request (requestErasure) that the owner completes from Today (completeRequest).
import { requireOwnerAction, type Role } from "../../platform/auth/roles.ts";
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import type { TxRunner } from "../../platform/tenancy/index.ts";
import type { ConsentLedger } from "../consent/ledger/index.ts";
import type { CheckpointWriter } from "../consent/checkpoint/index.ts";
import type { ConsentEvent, LedgerCheckpoint, SignedReceipt } from "../consent/types.ts";

/** Erasure requests are due 30 days after they are made: the period the receipt page states (CR1-R42.4). */
export const ERASURE_DUE_DAYS = 30;
export const ERASURE_DUE_WORDS = `We complete an erasure request within ${ERASURE_DUE_DAYS} days.`;

export const OWNER_ONLY_ERASE = "Only the owner of the workspace can erase a person. Ask the owner to do it.";
export const OWNER_ONLY_EXPORT = "Only the owner of the workspace can export a person's data. Ask the owner to do it.";
export const NOT_FOUND = "That person is not in this workspace.";

export type OwnerContext = WorkspaceContext & { role: Role };

/** What erase_person() returns. */
export interface ErasureOutcome {
  alreadyErased: boolean;
  /** The person and everyone merged into them. */
  people: string[];
  receipts: { id: string; payloadDigest: string }[];
  /** Rows deleted or redacted, by table. */
  deleted: Record<string, number>;
}

export interface ErasureRequest {
  id: string;
  workspaceId: string;
  personId: string;
  receiptId: string | null;
  requestedAt: string;
  dueAt: string;
  completedAt: string | null;
  completedBy: string | null;
}

/** An open request as Today and `/admin` list it (openErasureRequests). */
export interface OpenErasureRequest {
  id: string;
  personId: string;
  /** The person's display name, for the owner only. */
  personName: string;
  requestedAt: string;
  dueAt: string;
}

/** A receipt with its public fields only: no salts and no guardian details (AC-R37.8). */
export type PublicReceipt = Omit<SignedReceipt, "fieldSalts">;

/** Everything held about one person, for the owner's export and the receipt holder's own export. */
export interface PersonExportData {
  person: { id: string; displayName: string; title: string | null; organisation: string | null; status: "active" | "withdrawn" | "erased"; minorFlag: boolean; createdAt: string };
  /** The person and everyone merged into them; their data is listed together. */
  people: string[];
  identities: { kind: string; value: string; verified: boolean }[];
  facts: { id: string; kind: string; value: unknown; quote: string | null; status: string; confidence: string | null; sourceRef: string | null; createdAt: string }[];
  interactions: { id: string; channel: string; direction: string; occurredAt: string; summary: string | null }[];
  drafts: { id: string; channel: string; purpose: string; status: string; body: string; createdAt: string; outcome: string | null }[];
  /**
   * The person's reminders (CR2-R11.3, W5-06): the title as Today shows it, kind, note, due and snooze days (YYYY-MM-DD), state,
   * and created and done times. No reminder, assignee or actor id.
   */
  reminders: { title: string; kind: string; note: string | null; dueOn: string; snoozedUntil: string | null; state: "open" | "done"; createdAt: string; doneAt: string | null }[];
  receipts: PublicReceipt[];
  events: ConsentEvent[];
  ledger: { head: { seq: number; hash: string } | null; latestCheckpoint: Pick<LedgerCheckpoint, "seq" | "headHash" | "at" | "keyId" | "signature"> | null };
}

export interface ErasureStore {
  /** erase_person(); null when the person is not in the workspace. Joins the ambient transaction. */
  erasePerson(workspaceId: string, personId: string, actor: string): Promise<ErasureOutcome | null>;
  /** Marks every open request of these people completed and writes one audit row per request. Returns the completed ids. */
  completeOpenRequests(ctx: WorkspaceContext, personIds: string[], completedBy: string | null, actor: string, at: Date): Promise<string[]>;
  /** Inserts a request, or returns the open one (one open request per person); a new one writes its audit row. */
  openRequest(ctx: WorkspaceContext, personId: string, receiptId: string | null, actor: string, at: Date): Promise<{ request: ErasureRequest; created: boolean } | { erased: true } | null>;
  getRequest(workspaceId: string, id: string): Promise<ErasureRequest | null>;
  openRequests(workspaceId: string): Promise<OpenErasureRequest[]>;
  personExport(workspaceId: string, personId: string): Promise<PersonExportData | null>;
}

export interface ErasureDeps {
  tx: TxRunner;
  store: ErasureStore;
  ledger: ConsentLedger;
  checkpoints: CheckpointWriter;
  isDemoCopy: (workspaceId: string) => Promise<boolean>;
  system?: () => Date;
}

export type EraseResult =
  | { ok: true; alreadyErased: boolean; people: string[]; erasedEvents: number; completedRequests: string[]; checkpoint: LedgerCheckpoint | null }
  | { ok: false; code: "owner_only" | "not_found" | "not_demo"; message: string };

export type RequestResult =
  | { ok: true; created: boolean; request: ErasureRequest }
  | { ok: true; alreadyErased: true }
  | { ok: false; code: "not_found"; message: string };

export type CompleteResult = EraseResult | { ok: false; code: "request_not_found"; message: string };

export type ExportResult = { ok: true; data: PersonExportData } | { ok: false; code: "owner_only" | "not_found"; message: string };

export interface ErasureService {
  /** AC-R12.7, AC-R40.4: the owner erases a person. `actor` is the owner's member id. */
  eraseAsOwner(ctx: OwnerContext, personId: string, actor: string): Promise<EraseResult>;
  /** CR1-R42.3: the receipt page of a demo copy (the judge is the owner there). Refuses outside a live demo copy. */
  eraseInDemoCopy(ctx: WorkspaceContext, personId: string, actor: string): Promise<EraseResult>;
  /** CR1-R42.4: the receipt page outside a demo copy records a request, due in ERASURE_DUE_DAYS. Idempotent per person. */
  requestErasure(ctx: WorkspaceContext, personId: string, receiptId: string | null, actor: string): Promise<RequestResult>;
  /** CR1-R42.4: "Complete erasure" on Today. `memberId` is the owner completing it. */
  completeRequest(ctx: OwnerContext, requestId: string, memberId: string): Promise<CompleteResult>;
  /** AC-R12.7, AC-R40.8: the owner's JSON export of one person. */
  exportPerson(ctx: OwnerContext, personId: string): Promise<ExportResult>;
  openErasureRequests(workspaceId: string): Promise<OpenErasureRequest[]>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ownerOnly = (role: Role, action: "erase" | "export"): { ok: false; code: "owner_only"; message: string } | null => {
  try {
    requireOwnerAction(role, action);
    return null;
  } catch {
    return { ok: false, code: "owner_only", message: action === "erase" ? OWNER_ONLY_ERASE : OWNER_ONLY_EXPORT };
  }
};

export function createErasureService(deps: ErasureDeps): ErasureService {
  async function run(ctx: WorkspaceContext, personId: string, actor: string, completedBy: string | null): Promise<EraseResult> {
    if (!UUID.test(personId)) return { ok: false, code: "not_found", message: NOT_FOUND };
    const ws = ctx.workspaceId.toLowerCase();
    const c: WorkspaceContext = { ...ctx, workspaceId: ws };
    return deps.tx.run(ws, async () => {
      const out = await deps.store.erasePerson(ws, personId.toLowerCase(), actor);
      if (!out) return { ok: false, code: "not_found", message: NOT_FOUND } as const;
      let events: ConsentEvent[] = [];
      if (!out.alreadyErased && out.receipts.length > 0) {
        events = await deps.ledger.appendMany(
          out.receipts.map((r) => ({ kind: "erased" as const, actor, receiptId: r.id, payloadDigest: r.payloadDigest })),
          c,
        );
      }
      const completedRequests = await deps.store.completeOpenRequests(c, out.people, completedBy, actor, now(c, deps.system));
      const checkpoint = await deps.checkpoints.writeIfMoved(c);
      return { ok: true, alreadyErased: out.alreadyErased, people: out.people, erasedEvents: events.length, completedRequests, checkpoint } as const;
    });
  }

  return {
    async eraseAsOwner(ctx, personId, actor) {
      const refused = ownerOnly(ctx.role, "erase");
      if (refused) return refused;
      return run(ctx, personId, actor, UUID.test(actor) ? actor : null);
    },
    async eraseInDemoCopy(ctx, personId, actor) {
      if (!(await deps.isDemoCopy(ctx.workspaceId))) {
        return { ok: false, code: "not_demo", message: "Instant erasure is only for demo copies. A request was not recorded." };
      }
      return run(ctx, personId, actor, null);
    },
    async requestErasure(ctx, personId, receiptId, actor) {
      if (!UUID.test(personId)) return { ok: false, code: "not_found", message: NOT_FOUND };
      const r = await deps.tx.run(ctx.workspaceId, () => deps.store.openRequest(ctx, personId, receiptId, actor, now(ctx, deps.system)));
      if (!r) return { ok: false, code: "not_found", message: NOT_FOUND };
      if ("erased" in r) return { ok: true, alreadyErased: true };
      return { ok: true, created: r.created, request: r.request };
    },
    async completeRequest(ctx, requestId, memberId) {
      const refused = ownerOnly(ctx.role, "erase");
      if (refused) return refused;
      const request = UUID.test(requestId) ? await deps.store.getRequest(ctx.workspaceId, requestId) : null;
      if (!request) return { ok: false, code: "request_not_found", message: "That erasure request is not in this workspace." };
      return run(ctx, request.personId, memberId, UUID.test(memberId) ? memberId : null);
    },
    async exportPerson(ctx, personId) {
      const refused = ownerOnly(ctx.role, "export");
      if (refused) return refused;
      const data = UUID.test(personId) ? await deps.store.personExport(ctx.workspaceId, personId.toLowerCase()) : null;
      return data ? { ok: true, data } : { ok: false, code: "not_found", message: NOT_FOUND };
    },
    openErasureRequests: (ws) => deps.store.openRequests(ws),
  };
}

/**
 * The receipt holder's own export (CR1-R42.2, scoped by the N-07 mitigation): only what the receipts of that one link hold. Their
 * public fields (no salts, no member ids, no workspace id), the values proven by the receipts' own salted hashes (`given`), their
 * consent events, and the ledger head and latest checkpoint. Facts, interactions, drafts and other identities stay in the owner's
 * export (AC-R12.7); the `fullCopy` sentence says where to ask for them.
 */
export interface HolderExport {
  version: 2;
  generatedAt: string;
  business: string;
  scope: string;
  fullCopy: string;
  /** Values given on these receipts, proven by their salted hashes; empty after an erasure (the salts are gone). */
  given: Partial<Record<"name" | "email" | "phone" | "organisation", string>>;
  receipts: Omit<PublicReceipt, "capturedBy" | "workspaceId">[];
  events: Pick<ConsentEvent, "seq" | "kind" | "at" | "receiptId" | "payloadDigest" | "prevHash" | "hash">[];
  ledger: PersonExportData["ledger"];
}

export const HOLDER_EXPORT_SCOPE =
  "This file holds what the receipts on your link record: what you agreed to, when, how and on which channel, the salted hashes of the details you gave, the signed ledger events for those receipts, and the ledger head and latest signed checkpoint.";

export function fullCopySentence(grievanceContact: string | null): string {
  return grievanceContact
    ? `For a full copy of everything held about you, ask the business at ${grievanceContact}.`
    : "For a full copy of everything held about you, ask the business directly.";
}

export interface HolderExportInput {
  business: string;
  grievanceContact: string | null;
  /** The receipts issued with the link (linkReceipts in src/views/holder.ts). */
  receipts: SignedReceipt[];
  /** Events of those receipts only. */
  events: ConsentEvent[];
  given: HolderExport["given"];
  ledger: PersonExportData["ledger"];
}

export function holderExport(d: HolderExportInput, at: Date): HolderExport {
  const ids = new Set(d.receipts.map((r) => r.id));
  return {
    version: 2,
    generatedAt: at.toISOString(),
    business: d.business,
    scope: HOLDER_EXPORT_SCOPE,
    fullCopy: fullCopySentence(d.grievanceContact),
    given: { ...d.given },
    receipts: d.receipts.map(({ capturedBy: _by, workspaceId: _ws, fieldSalts: _salts, ...r }) => r),
    events: d.events
      .filter((e) => ids.has(e.receiptId))
      .sort((a, b) => a.seq - b.seq)
      .map((e) => ({ seq: e.seq, kind: e.kind, at: e.at, receiptId: e.receiptId, payloadDigest: e.payloadDigest, prevHash: e.prevHash, hash: e.hash })),
    ledger: d.ledger,
  };
}
