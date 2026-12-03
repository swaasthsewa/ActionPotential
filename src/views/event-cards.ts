// The card batch pages, /events/[id]/cards and /events/[id]/cards/[batchId] (CR-02 task W2-E6; CR2-R22.1, CR2-R22.2; AC-R4.1,
// AC-R4.2a, AC-R4.2b, AC-R4.8). Pure: no I/O, no React. The rules are in src/modules/cards/batch.ts, the store in
// src/modules/cards/batch-pg.ts. The routes answer 303 with a fixed ?error= or ?done= code, and only these maps turn a code
// into words, so nothing from the URL is ever shown.
import { SYNC_MESSAGES } from "../modules/capture/index.ts";
import { cardsWord, estimateWords, microsText, FILES_PER_POST, MAX_BATCH_CARDS, type CardReadMode, type EstimateBasis } from "../modules/cards/batch-words.ts";
import type { BatchCard, CardBatch } from "../modules/cards/batch-pg.ts";
import { NEEDS_NAME_TITLE } from "./event-captures.ts";

export const cardsPath = (eventId: string): string => `/events/${eventId}/cards`;
export const batchPath = (eventId: string, batchId: string): string => `/events/${eventId}/cards/${batchId}`;
/** Batch photos go to the capture route, so they share its request body limit (app/api/captures/batch-upload.ts). */
export const uploadPath = (eventId: string, batchId: string): string => `/api/captures?batch=${encodeURIComponent(batchId)}&event=${encodeURIComponent(eventId)}`;
export const createPath = (eventId: string): string => `/api/events/${eventId}/cards`;
export const confirmPath = (eventId: string, batchId: string): string => `/api/events/${eventId}/cards/${batchId}/confirm`;

export const BATCH_ERRORS: Readonly<Record<string, string>> = {
  count: `Enter how many cards are in this batch: a whole number from 1 to ${MAX_BATCH_CARDS}.`,
  college_fair: "Cards from a college fair cannot be uploaded as a batch: each visitor answers \"Are you 18 or older?\" at the booth. Capture them in Expo Mode instead.",
  not_found: "This batch was not found for this event. Start a new batch.",
  not_confirmed: "Confirm the estimate first. No card is read before you confirm.",
  full: "This batch already holds all its cards. Start a new batch for more.",
  index: "That card is not part of this batch. Start the upload again from this page.",
  no_files: `Pick up to ${FILES_PER_POST} card photos to upload.`,
  too_large: `Send at most ${FILES_PER_POST} photos at a time from this form, each up to 10 MB.`,
  failed: "The batch could not be saved right now. Nothing was changed. Try again.",
  ...SYNC_MESSAGES,
};

export const BATCH_DONE: Readonly<Record<string, string>> = {
  confirmed: "Confirmed. Upload the photos below; each card is read once it arrives.",
  added: "Photos added. Each card is read in the background and then waits for your review.",
};

/** The fixed words for a ?error= or ?done= code, or null for an unknown code (nothing from the URL is shown). */
export function batchFlash(error: string | undefined, done: string | undefined): { tone: "error" | "done"; text: string } | null {
  if (error && Object.hasOwn(BATCH_ERRORS, error)) return { tone: "error", text: BATCH_ERRORS[error] ?? "" };
  if (done && Object.hasOwn(BATCH_DONE, done)) return { tone: "done", text: BATCH_DONE[done] ?? "" };
  return null;
}

export const BATCH_INTRO =
  "Upload a drawer of business cards from this event. You see the estimated AI cost first, and no card is read until you confirm it. Each card then waits for your review, as a card from Expo Mode does.";
export const BATCH_TAG_NOTE = "Every card of a batch is tagged Warm, because there was no booth conversation to judge by.";

/** How a batch stands, for the batch list and the batch page. */
export type BatchState = "confirm" | "upload" | "done";

export const batchState = (b: Pick<CardBatch, "confirmedAt" | "uploaded" | "count">): BatchState => (b.confirmedAt === null ? "confirm" : b.uploaded < b.count ? "upload" : "done");

/** The batch's status sentence (the page's heading). */
export function batchSentence(b: Pick<CardBatch, "confirmedAt" | "uploaded" | "count" | "source">): string {
  const state = batchState(b);
  if (state === "confirm") return b.source === "sample" ? `${cardsWord(b.count)} ready: confirm the estimate to read them` : `${cardsWord(b.count)}: confirm the estimate before any card is read`;
  if (state === "upload") return `${b.uploaded} of ${cardsWord(b.count)} uploaded`;
  return `All ${cardsWord(b.count)} uploaded`;
}

/**
 * The stored estimate in words. The amount is the one stored with the batch (what the member confirms); the reason for a zero
 * comes from how this site reads cards now (`mode`), or a general one when that has changed since.
 */
export function storedEstimateWords(b: Pick<CardBatch, "count" | "estimateMicros" | "simulated">, mode: CardReadMode): string {
  if (b.simulated) {
    if (mode !== "live") return estimateWords(b.count, { mode, rateMissing: false, unitsPerCard: 0 });
    return `Estimated AI cost for ${cardsWord(b.count)}: ₹0. The Simulator read cards on this site when this batch was made, so no AI is paid for.`;
  }
  if (b.estimateMicros === 0) return estimateWords(b.count, { mode: "live", rateMissing: true, unitsPerCard: 0 });
  return `Estimated AI cost for ${cardsWord(b.count)}: up to ${microsText(b.estimateMicros)}, from each card's token budget at the configured rate.`;
}

export interface BatchListItem {
  id: string;
  href: string;
  title: string;
  detail: string;
}

/** An event's batches for the start page, newest first. */
export function batchListView(batches: readonly CardBatch[]): BatchListItem[] {
  return batches.map((b) => ({
    id: b.id,
    href: batchPath(b.eventId, b.id),
    title: batchSentence(b),
    detail: `${b.source === "sample" ? "Sample cards. " : ""}Started ${b.createdAt.slice(0, 16).replace("T", " ")} UTC. ${b.cardGiven ? "Marked as cards given for a follow-up." : "No basis recorded: each person is asked first."}`,
  }));
}

export interface BatchCardView {
  id: string;
  label: string;
  status: string;
  href: string;
  simulated: boolean;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, 300) : null);

/** One card of the batch: its place, what was read and where it stands, with the link to its review. */
export function batchCardView(c: BatchCard): BatchCardView {
  const needsName = c.fields.review === "no_name";
  const name = str(c.fields.name);
  const place = c.index === null ? "Card" : `Card ${c.index + 1}`;
  const status =
    c.status === "synced"
      ? "Waiting to be read"
      : needsName
        ? NEEDS_NAME_TITLE
        : c.status === "done"
          ? c.reviewedAt
            ? "Confirmed"
            : "Read: waiting for your review"
          : c.status === "unreadable"
            ? "Could not be read"
            : c.status === "not_a_card"
              ? "Not a business card"
              : (str(c.fields.reason) ?? "Could not be read");
  return { id: c.id, label: name ? `${place}: ${name}` : place, status, href: `/captures/${encodeURIComponent(c.id)}`, simulated: c.simulated };
}

export interface BatchPageView {
  state: BatchState;
  sentence: string;
  estimate: string;
  /** The Simulator reads these cards, so the estimate carries the Simulated label. */
  simulated: boolean;
  basisLine: string;
  progress: { value: number; max: number; text: string };
  cards: BatchCardView[];
  waiting: number;
  backHref: string;
  confirmAction: string;
  uploadAction: string;
  /** A sample batch gets its photos from the App when it is confirmed, so it shows no upload form. */
  sample: boolean;
}

export function batchPageView(b: CardBatch, cards: readonly BatchCard[], mode: CardReadMode): BatchPageView {
  const state = batchState(b);
  return {
    state,
    sentence: batchSentence(b),
    estimate: storedEstimateWords(b, mode),
    simulated: b.simulated,
    basisLine:
      b.confirmedAt === null
        ? "Nothing has been read yet."
        : b.cardGiven
          ? "You confirmed these people gave you their cards for a follow-up, so each card records that basis."
          : "No basis is recorded for these cards: each person shows \"No basis to contact yet: ask first\".",
    progress: { value: b.uploaded, max: b.count, text: `${b.uploaded} of ${cardsWord(b.count)} uploaded` },
    cards: cards.map(batchCardView),
    waiting: cards.filter((c) => c.status === "synced").length,
    backHref: `/events/${b.eventId}`,
    confirmAction: confirmPath(b.eventId, b.id),
    uploadAction: uploadPath(b.eventId, b.id),
    sample: b.source === "sample",
  };
}

/** What the start page hands the upload island: the limits and the estimate basis, so it shows the server's figure. */
export interface UploadIslandProps {
  eventId: string;
  basis: EstimateBasis;
}
