// Postgres store for card batches (CR-02 task W2-E6; CR2-R22.1, CR2-R22.2; migration 0044). Every query runs inside
// withWorkspace (forced RLS, role ap_app), and every change writes its audit row in the same transaction. The rules are in
// ./batch.ts.
//   * createCardBatch: the batch with its count and estimate, not confirmed. Nothing is read yet.
//   * confirmCardBatch: the member confirms the estimate and answers "These people gave me their cards for a follow-up". A
//     sample batch (the demo copy's "Upload 12 sample cards") gets its 12 Simulated photos here, in the same transaction.
//   * addBatchCards: one card per request from the upload island (its index), or a few from the no-script form (the next free
//     indexes). Each card is checked as an Expo Mode capture is (validateSync: JPEG or PNG by content, 10 MB) and stored with
//     insertCapture, which counts it, enqueues capture_process and writes its capture.sync audit row. migration 0044's
//     trigger refuses a card for a batch that is not confirmed or is full; the batch row is locked first, so two posts at once
//     cannot both take the last place.
//   * startSampleCardBatch: the function ZK's demo action calls (it is refused outside a live demo copy).
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import { asksAge } from "../../views/events.ts";
import { cardPhoto } from "../../platform/simulators/card-photo.ts";
import { SIMULATED_CARDS } from "../../platform/simulators/cards.ts";
import { validateSync, type SyncRefusal, type UploadedRef } from "../capture/index.ts";
import { insertCapture } from "../capture/pg-store.ts";
import { BATCH_TAG, batchAgreement, batchClientId, batchEstimate, batchIndexOf, freeIndexes, type BatchEstimate } from "./batch.ts";
import { FILES_PER_POST, SAMPLE_BATCH_CARDS, type EstimateBasis } from "./batch-words.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BatchSource = "upload" | "sample";

export interface CardBatch {
  id: string;
  eventId: string;
  eventName: string;
  count: number;
  estimateMicros: number;
  simulated: boolean;
  source: BatchSource;
  cardGiven: boolean;
  confirmedAt: string | null;
  createdBy: string;
  createdAt: string;
  /** Cards stored so far. */
  uploaded: number;
}

/** One card of a batch, for the batch page. The photo is never read here. */
export interface BatchCard {
  id: string;
  /** Its place in the batch (0 to count - 1). */
  index: number | null;
  status: string;
  personId: string | null;
  fields: Record<string, unknown>;
  simulated: boolean;
  reviewedAt: string | null;
}

const BATCH_COLUMNS =
  "b.id, b.event_id, e.name AS event_name, b.count, b.estimate_micros, b.simulated, b.source, b.card_given, b.confirmed_at, b.created_by, b.created_at, " +
  "(SELECT count(*)::int FROM captures c WHERE c.workspace_id = b.workspace_id AND c.batch_id = b.id) AS uploaded";

const batchOf = (r: Row): CardBatch => ({
  id: String(r.id),
  eventId: String(r.event_id),
  eventName: String(r.event_name),
  count: Number(r.count),
  estimateMicros: Number(r.estimate_micros),
  simulated: r.simulated === true,
  source: r.source === "sample" ? "sample" : "upload",
  cardGiven: r.card_given === true,
  confirmedAt: r.confirmed_at == null ? null : iso(r.confirmed_at),
  createdBy: String(r.created_by),
  createdAt: iso(r.created_at),
  uploaded: Number(r.uploaded ?? 0),
});

export type CreateBatchResult = { ok: true; id: string } | { ok: false; code: "not_found" | "college_fair" | "not_demo" };

/**
 * Makes a batch of `estimate.cards` cards for an event, not confirmed (AC-R4.2a). Refused for an event of another workspace
 * (not_found) and for a college fair, where every capture needs the visitor's own answer to "Are you 18 or older?" (AC-R38.6),
 * which a card in a drawer cannot give. A sample batch is refused outside a live demo copy.
 */
export async function createCardBatch(
  client: TxClient,
  ctx: WorkspaceContext,
  memberId: string,
  i: { eventId: string; estimate: BatchEstimate; source?: BatchSource },
): Promise<CreateBatchResult> {
  const ws = ctx.workspaceId;
  if (!UUID.test(i.eventId)) return { ok: false, code: "not_found" };
  const source = i.source ?? "upload";
  return withWorkspace(client, ws, async (tx) => {
    const ev = rowsOf(await tx.query("SELECT kind FROM events WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, i.eventId]))[0];
    if (!ev) return { ok: false, code: "not_found" };
    if (asksAge(String(ev.kind))) return { ok: false, code: "college_fair" };
    if (source === "sample" && !(await isLiveDemoCopy(tx, ws))) return { ok: false, code: "not_demo" };
    const at = now(ctx).toISOString();
    const id = String(
      rowsOf(
        await tx.query(
          "INSERT INTO card_batches (workspace_id, event_id, count, estimate_micros, simulated, source, created_by, created_at) " +
            "VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::uuid, $8::timestamptz) RETURNING id",
          [ws, i.eventId, i.estimate.cards, i.estimate.micros, i.estimate.simulated, source, memberId, at],
        ),
      )[0]?.id,
    );
    await recordAudit(tx, ctx, {
      actor: memberId,
      action: "card_batch.create",
      entity: "card_batch",
      entityId: id,
      before: null,
      after: { event: i.eventId, count: i.estimate.cards, estimate_micros: i.estimate.micros, simulated: i.estimate.simulated, source },
    });
    return { ok: true, id };
  });
}

async function isLiveDemoCopy(tx: TxClient, ws: string): Promise<boolean> {
  return rowsOf(await tx.query("SELECT demo_expires_at > now() AS live FROM workspaces WHERE id = $1::uuid AND demo_expires_at IS NOT NULL", [ws]))[0]?.live === true;
}

/** One batch of an event with its cards in batch order, or null (another workspace's or event's batch reads as not found). */
export async function loadCardBatch(client: TxClient, ws: string, eventId: string, batchId: string): Promise<{ batch: CardBatch; cards: BatchCard[] } | null> {
  if (!UUID.test(eventId) || !UUID.test(batchId)) return null;
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(
      await tx.query(`SELECT ${BATCH_COLUMNS} FROM card_batches b JOIN events e ON e.id = b.event_id AND e.workspace_id = b.workspace_id WHERE b.workspace_id = $1::uuid AND b.event_id = $2::uuid AND b.id = $3::uuid`, [
        ws,
        eventId,
        batchId,
      ]),
    )[0];
    if (!r) return null;
    const cards = rowsOf(
      await tx.query(
        "SELECT id, client_capture_id, status, person_id, fields, simulated, reviewed_at FROM captures WHERE workspace_id = $1::uuid AND batch_id = $2::uuid ORDER BY captured_at, id",
        [ws, batchId],
      ),
    )
      .map((c) => {
        const fields = typeof c.fields === "string" ? (JSON.parse(c.fields) as unknown) : c.fields;
        return {
          id: String(c.id),
          index: batchIndexOf(String(c.client_capture_id)),
          status: String(c.status),
          personId: c.person_id == null ? null : String(c.person_id),
          fields: fields && typeof fields === "object" ? (fields as Record<string, unknown>) : {},
          simulated: c.simulated === true,
          reviewedAt: c.reviewed_at == null ? null : iso(c.reviewed_at),
        };
      })
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return { batch: batchOf(r), cards };
  });
}

/** An event's batches, newest first (at most `limit`). */
export async function listCardBatches(client: TxClient, ws: string, eventId: string, limit = 20): Promise<CardBatch[]> {
  if (!UUID.test(eventId)) return [];
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        `SELECT ${BATCH_COLUMNS} FROM card_batches b JOIN events e ON e.id = b.event_id AND e.workspace_id = b.workspace_id ` +
          "WHERE b.workspace_id = $1::uuid AND b.event_id = $2::uuid ORDER BY b.created_at DESC, b.id DESC LIMIT $3",
        [ws, eventId, limit],
      ),
    ).map(batchOf),
  );
}

export type ConfirmResult = "confirmed" | "already" | "not_found";

/**
 * The member confirms the estimate (AC-R4.2a) and answers the card_given question (AC-R4.8). Only an unconfirmed batch; a
 * second confirm changes nothing ("already"). A sample batch's 12 photos are stored here, so they too are read only now.
 */
export async function confirmCardBatch(client: TxClient, ctx: WorkspaceContext, memberId: string, eventId: string, batchId: string, cardGiven: boolean): Promise<ConfirmResult> {
  const ws = ctx.workspaceId;
  if (!UUID.test(eventId) || !UUID.test(batchId)) return "not_found";
  return withWorkspace(client, ws, async (tx) => {
    const b = rowsOf(
      await tx.query("SELECT count, source, confirmed_at FROM card_batches WHERE workspace_id = $1::uuid AND event_id = $2::uuid AND id = $3::uuid FOR UPDATE", [ws, eventId, batchId]),
    )[0];
    if (!b) return "not_found";
    if (b.confirmed_at != null) return "already";
    const at = now(ctx).toISOString();
    await tx.query("UPDATE card_batches SET confirmed_at = $3::timestamptz, card_given = $4 WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, batchId, at, cardGiven]);
    await recordAudit(tx, ctx, {
      actor: memberId,
      action: "card_batch.confirm",
      entity: "card_batch",
      entityId: batchId,
      before: { confirmed: false },
      after: { confirmed: true, count: Number(b.count), card_given: cardGiven },
    });
    if (b.source === "sample") {
      // Synthetic photos the Vision Simulator reads as the sample cards (src/platform/simulators/card-photo.ts), demo copies only.
      if (!(await isLiveDemoCopy(tx, ws))) return "not_found";
      for (let i = 0; i < Number(b.count); i++) {
        const r = await storeCard(tx, ws, memberId, eventId, batchId, i, new Uint8Array(cardPhoto(i % SIMULATED_CARDS.length).buffer), cardGiven, at);
        if (!r.ok) throw new Error(`sample card ${i} was refused: ${r.code}`);
      }
    }
    return "confirmed";
  });
}

type StoreCardResult = { ok: true; created: boolean } | { ok: false; code: SyncRefusal["code"] };

async function storeCard(tx: TxClient, ws: string, memberId: string, eventId: string, batchId: string, index: number, image: Uint8Array | null, cardGiven: boolean, at: string, imageRef: UploadedRef | null = null): Promise<StoreCardResult> {
  const clientCaptureId = batchClientId(batchId, index);
  if (clientCaptureId === null) return { ok: false, code: "invalid" };
  // A photo the browser put in S3 (CR2-R37.1) is checked by its size and first bytes, as an Expo Mode capture's is.
  const v = validateSync({ clientCaptureId, eventId, tag: BATCH_TAG, agreement: batchAgreement(cardGiven), note: null, capturedAt: at, image, imageRef }, at);
  if (!v.ok) return { ok: false, code: v.code };
  const r = await insertCapture(tx, ws, memberId, v.capture, batchId);
  if ("unknownEvent" in r) return { ok: false, code: "unknown_event" };
  if ("needsAge" in r) return { ok: false, code: "age" };
  return { ok: true, created: r.created };
}

export type AddCardsResult =
  | { ok: true; added: number; repeated: number; uploaded: number; count: number; refused: SyncRefusal["code"] | null }
  | { ok: false; code: "not_found" | "not_confirmed" | "full" | "index" };

/**
 * Stores photos as cards of a confirmed batch (CR2-R22.2). A photo with an `index` (the upload island) takes that place, and
 * the same index again is a repeat that stores nothing (AC-P7); photos without one (the no-script form, at most
 * FILES_PER_POST) take the next free places. A photo that is not a JPEG or PNG, or is over 10 MB, is refused with the Expo
 * Mode words (`refused`, the first such code) and the others are kept.
 */
export async function addBatchCards(
  client: TxClient,
  ctx: WorkspaceContext,
  memberId: string,
  eventId: string,
  batchId: string,
  files: readonly { index: number | null; image: Uint8Array | null; imageRef?: UploadedRef | null }[],
): Promise<AddCardsResult> {
  const ws = ctx.workspaceId;
  if (!UUID.test(eventId) || !UUID.test(batchId)) return { ok: false, code: "not_found" };
  return withWorkspace(client, ws, async (tx) => {
    const b = rowsOf(
      await tx.query("SELECT count, source, card_given, confirmed_at FROM card_batches WHERE workspace_id = $1::uuid AND event_id = $2::uuid AND id = $3::uuid FOR UPDATE", [ws, eventId, batchId]),
    )[0];
    if (!b) return { ok: false, code: "not_found" };
    if (b.confirmed_at == null) return { ok: false, code: "not_confirmed" };
    // A sample batch's photos come from the App at its confirmation, never from an upload.
    if (b.source === "sample") return { ok: false, code: "full" };
    const count = Number(b.count);
    const taken = rowsOf(await tx.query("SELECT client_capture_id FROM captures WHERE workspace_id = $1::uuid AND batch_id = $2::uuid", [ws, batchId]))
      .map((r) => batchIndexOf(String(r.client_capture_id)))
      .filter((x): x is number => x !== null);
    const unplaced = files.filter((f) => f.index === null).slice(0, FILES_PER_POST);
    const free = freeIndexes(count, taken, unplaced.length);
    const placed = files.filter((f) => f.index !== null);
    if (placed.some((f) => (f.index ?? -1) < 0 || (f.index ?? count) >= count)) return { ok: false, code: "index" };
    const newOnes = placed.filter((f) => !taken.includes(f.index ?? -1));
    if (free.length < unplaced.length || (newOnes.length > 0 && taken.length + newOnes.length > count)) return { ok: false, code: "full" };
    const work = [...placed, ...unplaced.map((f, k) => ({ ...f, index: free[k] ?? null }))];
    const at = now(ctx).toISOString();
    let added = 0;
    let repeated = 0;
    let refused: SyncRefusal["code"] | null = null;
    for (const f of work) {
      if (f.index === null) continue;
      if (taken.includes(f.index)) {
        repeated++;
        continue;
      }
      const r = await storeCard(tx, ws, memberId, eventId, batchId, f.index, f.image, b.card_given === true, at, f.imageRef ?? null);
      if (!r.ok) refused ??= r.code;
      else if (r.created) added++;
      else repeated++;
    }
    return { ok: true, added, repeated, uploaded: taken.length + added, count, refused };
  });
}

export type SampleBatchResult = { ok: true; location: string; batchId: string } | { ok: false; code: "not_demo" | "no_event" };

/**
 * "Upload 12 sample cards" (CR2-R22.2, AC-R13.3b), for ZK's demo action: a sample batch of SAMPLE_BATCH_CARDS cards for the
 * demo copy's newest event that is not a college fair, not confirmed, so the member sees the estimate (₹0, Simulated, in a
 * demo copy) and confirms it like any batch. Refused outside a live demo copy. `basis` is the site's estimate basis
 * (siteEstimateBasis in ./batch-site.ts). Returns the batch page to open.
 */
export async function startSampleCardBatch(client: TxClient, ctx: WorkspaceContext, memberId: string, basis: EstimateBasis): Promise<SampleBatchResult> {
  const ws = ctx.workspaceId;
  const ev = await withWorkspace(client, ws, async (tx) => {
    if (!(await isLiveDemoCopy(tx, ws))) return "not_demo" as const;
    const r = rowsOf(
      await tx.query("SELECT id FROM events WHERE workspace_id = $1::uuid AND kind <> 'college_fair' ORDER BY starts_on DESC NULLS LAST, created_at DESC, id DESC LIMIT 1", [ws]),
    )[0];
    return r ? String(r.id) : null;
  });
  if (ev === "not_demo") return { ok: false, code: "not_demo" };
  if (ev === null) return { ok: false, code: "no_event" };
  const made = await createCardBatch(client, ctx, memberId, { eventId: ev, estimate: batchEstimate(SAMPLE_BATCH_CARDS, basis), source: "sample" });
  if (!made.ok) return { ok: false, code: made.code === "not_demo" ? "not_demo" : "no_event" };
  return { ok: true, batchId: made.id, location: `/events/${ev}/cards/${made.id}` };
}
