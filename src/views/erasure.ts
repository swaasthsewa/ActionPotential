// Export and erasure actions behind the routes (CR1-R42.2 to CR1-R42.4, original tasks 35.1 and 35.2, OD-K = A). Pure: ports in,
// results out, so the routes stay thin and these are unit tested.
//   GET  /api/c/r/[receiptToken]/export  -> receiptExportAction: the holder's own JSON
//   POST /api/c/r/[receiptToken]/erase   -> receiptEraseAction: a demo copy erases at once, otherwise a request is recorded
//   POST /api/erasure/[id]/complete      -> completeErasureAction: the owner completes a request
//   GET  /api/people/[id]/export         -> ownerExportAction: the owner's JSON export of a person
// Redirects carry fixed codes and an ISO date only; the words come from the notice functions below.
import { hashToken } from "../platform/security/tokens.ts";
import { now } from "../platform/clock/index.ts";
import type { SignedReceipt } from "../modules/consent/types.ts";
import type { ConsentStore } from "../modules/consent/ledger/index.ts";
import { ERASURE_DUE_DAYS, holderExport, type ErasureService, type OpenErasureRequest, type OwnerContext } from "../modules/erasure/index.ts";
import { formatWhen } from "../modules/drafts/index.ts";
import { INVALID_LINK, type BusinessInfo, type PublicResolver } from "./public-consent.ts";
import { givenOnReceipts, linkReceipts, type HolderStore } from "./holder.ts";

export interface ReceiptErasureDeps {
  resolver: PublicResolver;
  receiptById(workspaceId: string, receiptId: string): Promise<SignedReceipt | null>;
  business(workspaceId: string): Promise<BusinessInfo | null>;
  service: ErasureService;
  /** The link's receipts and their events, for the holder's export (CR1-R42.2). */
  consent: Pick<ConsentStore, "receiptsForPerson" | "eventsForReceipts">;
  holder: HolderStore;
}

async function holderOf(deps: ReceiptErasureDeps, token: string): Promise<{ workspaceId: string; receipt: SignedReceipt; business: BusinessInfo } | null> {
  if (typeof token !== "string" || token.length < 16 || token.length > 64) return null;
  const hit = await deps.resolver.resolve("receipt", hashToken(token));
  if (!hit) return null;
  const receipt = await deps.receiptById(hit.workspaceId, hit.targetId);
  if (!receipt) return null;
  const business = await deps.business(hit.workspaceId);
  return business ? { workspaceId: hit.workspaceId, receipt, business } : null;
}

export type FileResult = { ok: true; filename: string; body: string } | { ok: false; status: 403 | 404; message: string };

/**
 * CR1-R42.2 with the N-07 scope: what that link's receipts hold (public fields, the values their salted hashes prove, their events)
 * and the ledger head and latest checkpoint. No facts, interactions, drafts, other identities, salts, member ids or other person.
 */
export async function receiptExportAction(deps: ReceiptErasureDeps, token: string): Promise<FileResult> {
  const h = await holderOf(deps, token);
  if (!h) return { ok: false, status: 404, message: INVALID_LINK };
  const mine = await deps.consent.receiptsForPerson(h.workspaceId, h.receipt.personId);
  const receipts = linkReceipts(mine, h.receipt);
  const [events, candidates, ledger] = await Promise.all([
    deps.consent.eventsForReceipts(h.workspaceId, receipts.map((r) => r.id)),
    deps.holder.candidates(h.workspaceId, h.receipt.personId),
    deps.holder.ledgerTip(h.workspaceId),
  ]);
  const at = now(h.business.ctx);
  const body = holderExport({ business: h.business.name, grievanceContact: h.business.grievanceContact, receipts, events, given: givenOnReceipts(receipts, candidates), ledger }, at);
  return { ok: true, filename: `my-data-${at.toISOString().slice(0, 10)}.json`, body: JSON.stringify(body, null, 2) };
}

export interface EraseRedirect {
  location: string;
}

/**
 * CR1-R42.3, CR1-R42.4: in a live demo copy the owner erasure runs at once and the page shows the erased state (`?erased=1`).
 * Otherwise one open request is recorded with its audit row, and the page shows the due date (`?erasure_requested=1&due=`).
 */
export async function receiptEraseAction(deps: ReceiptErasureDeps & { isDemoCopy(workspaceId: string): Promise<boolean> }, token: string): Promise<EraseRedirect> {
  const h = await holderOf(deps, token);
  if (!h) return { location: "/" };
  const here = `/c/r/${encodeURIComponent(token)}`;
  const actor = `person:${h.receipt.personId}`;
  if (await deps.isDemoCopy(h.workspaceId)) {
    const r = await deps.service.eraseInDemoCopy(h.business.ctx, h.receipt.personId, actor);
    return { location: r.ok ? `${here}?erased=1` : `${here}?error=erase` };
  }
  const r = await deps.service.requestErasure(h.business.ctx, h.receipt.personId, h.receipt.id, actor);
  if (!r.ok) return { location: `${here}?error=erase` };
  if ("alreadyErased" in r) return { location: `${here}?erased=1` };
  return { location: `${here}?erasure_requested=1&due=${encodeURIComponent(r.request.dueAt.slice(0, 10))}` };
}

export interface ReceiptErasureNotice {
  kind: "erased" | "requested";
  text: string;
}

/** The receipt page line for ?erased=1 or ?erasure_requested=1&due=YYYY-MM-DD; null for anything else. */
export function receiptErasureNotice(q: { erased?: string; erasure_requested?: string; due?: string }): ReceiptErasureNotice | null {
  if (q.erased === "1") {
    return { kind: "erased", text: "Your personal details were erased. The signed record of what you agreed to stays, without them, and the ledger still checks out." };
  }
  if (q.erasure_requested === "1") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(q.due ?? "");
    const due = m ? new Date(`${q.due}T00:00:00.000Z`) : null;
    if (!due || Number.isNaN(due.getTime())) return null;
    const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(due);
    return { kind: "requested", text: `We recorded your request to erase your personal details. The business must complete it by ${day}, within ${ERASURE_DUE_DAYS} days.` };
  }
  return null;
}

/** Fixed `?error=` and `?erasure=` codes for the owner's erasure actions, mapped to fixed words. */
export const ERASURE_RESULTS: Record<string, string> = {
  completed: "The erasure is complete. The person's details are gone, and the ledger still checks out with a new signed checkpoint.",
  erasure_owner_only: "Only the owner of the workspace can complete an erasure. Ask the owner to do it.",
  erasure_not_found: "That erasure request is not in this workspace.",
  erasure_failed: "The erasure could not be completed right now. Nothing was changed. Try again.",
};

export const erasureResultText = (code: string | undefined): string | null => (code && Object.hasOwn(ERASURE_RESULTS, code) ? ERASURE_RESULTS[code] : null);

/** POST /api/erasure/[id]/complete. Owner only; the redirect goes back to Today with a fixed code. */
export async function completeErasureAction(ctx: OwnerContext, memberId: string, requestId: string, service: ErasureService): Promise<EraseRedirect> {
  if (ctx.role !== "owner") return { location: "/?error=erasure_owner_only" };
  const r = await service.completeRequest(ctx, requestId, memberId);
  if (r.ok) return { location: "/?erasure=completed" };
  return { location: r.code === "owner_only" ? "/?error=erasure_owner_only" : "/?error=erasure_not_found" };
}

/** GET /api/people/[id]/export (AC-R12.7, AC-R40.8): the owner's JSON export. */
export async function ownerExportAction(ctx: OwnerContext, personId: string, service: ErasureService): Promise<FileResult> {
  const r = await service.exportPerson(ctx, personId);
  if (!r.ok) return r.code === "owner_only" ? { ok: false, status: 403, message: r.message } : { ok: false, status: 404, message: r.message };
  return { ok: true, filename: `person-export-${r.data.person.id.slice(0, 8)}-${now(ctx).toISOString().slice(0, 10)}.json`, body: JSON.stringify(r.data, null, 2) };
}

/** One open request as Today and `/admin` show it, with the form action for "Complete erasure". */
export interface ErasureRequestView {
  id: string;
  personId: string;
  who: string;
  requested: string;
  due: string;
  overdue: boolean;
  completeAction: string;
  completeLabel: string;
}

export function erasureRequestViews(rows: OpenErasureRequest[], at: Date): ErasureRequestView[] {
  return rows.map((r) => ({
    id: r.id,
    personId: r.personId,
    who: r.personName,
    requested: formatWhen(new Date(r.requestedAt)),
    due: formatWhen(new Date(r.dueAt)),
    overdue: new Date(r.dueAt).getTime() < at.getTime(),
    completeAction: `/api/erasure/${encodeURIComponent(r.id)}/complete`,
    completeLabel: "Complete erasure",
  }));
}
