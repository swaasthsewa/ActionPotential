// The card batch routes' answers (CR-02 task W2-E6). A plain form post gets 303 to a page with a fixed ?error= or ?done= code;
// the upload island (components/expo/card-batch-upload.tsx) sends `Accept: application/json` and gets JSON with the same
// code and its fixed words, so it can carry on file by file. Pure.
import { BATCH_DONE, BATCH_ERRORS } from "./event-cards.ts";

export const wantsJson = (req: Request): boolean => (req.headers.get("accept") ?? "").includes("application/json");

const headers = { "Cache-Control": "no-store" } as const;

export const see = (location: string): Response => new Response(null, { status: 303, headers: { ...headers, Location: location } });

export const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json; charset=utf-8" } });

/** A refusal: JSON `{ ok: false, code, message }` for the island, else 303 to `page?error=code`. */
export function refuse(req: Request, page: string, code: string, status = 422): Response {
  const message = BATCH_ERRORS[code] ?? BATCH_ERRORS.failed;
  return wantsJson(req) ? json(status, { ok: false, code, message }) : see(`${page}?error=${encodeURIComponent(code)}`);
}

/** A success: JSON `{ ok: true, location, ...extra }` for the island, else 303 to `location` (with ?done=code when given). */
export function done(req: Request, location: string, code: string | null, extra: Record<string, unknown> = {}): Response {
  if (wantsJson(req)) return json(200, { ok: true, location, ...(code ? { message: BATCH_DONE[code] ?? null } : {}), ...extra });
  return see(code ? `${location}?done=${encodeURIComponent(code)}` : location);
}
