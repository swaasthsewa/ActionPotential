// Upload body limit (CR1-R8.1, CR-D06, AC-R29.2). Pure: the upload routes call it before they read a byte of the body.
// Without a declared length a chunked body has no size until it has been read, so a few large chunked uploads could fill
// the memory of the 2 GiB host. A missing length is therefore refused (411), a malformed one too (400), and one over the
// route's limit is refused (413), each with a plain reason. Caddy's request_body max_size is the second line (Caddyfile).

import { SIZE_LIMITS } from "./index.ts";
import { MAX_AUDIO_BYTES } from "../capture/voice-note.ts";

export type ContentLengthCode = "length_required" | "length_invalid" | "too_large";

const KB = 1024;
const MB = 1024 * KB;

/**
 * The largest body each upload route reads: the file limit (AC-R29.1) plus room for the multipart framing and the other form
 * fields. /api/imports takes the largest import kind, because the kind is only known once the body is read. The Caddyfile
 * allows a little more on each path, so the App answers with its own reason first; deploy-assets.test.ts checks the order.
 */
export const UPLOAD_BODY_LIMITS = {
  imports: Math.max(SIZE_LIMITS.whatsapp, SIZE_LIMITS.mbox) + MB,
  // A capture is a photo and, with a voice note, its recording (5 MB, CR-01 task 50.3).
  captures: SIZE_LIMITS.image + MAX_AUDIO_BYTES + 64 * KB,
} as const;

export type ContentLengthCheck =
  | { ok: true; bytes: number }
  | { ok: false; status: 400 | 411 | 413; code: ContentLengthCode; reason: string };

/** Whole megabytes for the reason text, rounded up so the stated limit is never below the real one. */
export const megabytes = (bytes: number): string => `${Math.ceil(bytes / MB)} MB`;

/** RFC 9110 section 8.6: one or more digits, nothing else. Leading and trailing spaces are allowed around the field value. */
const DIGITS = /^\d+$/;

/**
 * Checks a request's `Content-Length` header against `maxBytes` (the largest body the route accepts, framing included).
 * `tooLarge` is the reason shown when the body is over the limit; the default names the limit.
 */
export function checkContentLength(header: string | null, maxBytes: number, tooLarge?: string): ContentLengthCheck {
  if (header === null) {
    return {
      ok: false,
      status: 411,
      code: "length_required",
      reason: "The upload did not say how large it is, so it was refused before it was read. Send the file again from the form; browsers add the size themselves.",
    };
  }
  const value = header.trim();
  const bytes = DIGITS.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(bytes)) {
    return {
      ok: false,
      status: 400,
      code: "length_invalid",
      reason: "The upload gave a size that is not a whole number of bytes, so it was refused before it was read. Send the file again from the form.",
    };
  }
  if (bytes > maxBytes) {
    return {
      ok: false,
      status: 413,
      code: "too_large",
      reason: tooLarge ?? `The upload is larger than the ${megabytes(maxBytes)} limit, so it was refused before it was read. Send a smaller file.`,
    };
  }
  return { ok: true, bytes };
}
