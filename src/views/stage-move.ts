// The stage move action behind POST /api/opportunities/[id]/move (CR1-R31.4). Pure: the route passes the store call in.
// The browser goes back to an allow-listed same-site page with `?moved=<stage>&deal=<id>`, or with `?error=<code>` whose text
// comes from the fixed table below: a refusal travels as a code, never as text from the URL.
import { isDealStage, movedMessage, MOVE_REFUSALS, type DealStage } from "../modules/pipeline/board.ts";
import type { MoveResult } from "../modules/pipeline/pg-store.ts";

export const MOVE_ERRORS = {
  ...MOVE_REFUSALS,
  unavailable: "The deal could not be moved right now. Nothing was changed. Try again later.",
} as const;
export type MoveErrorCode = keyof typeof MOVE_ERRORS;

/** The page shows only text from the fixed table above, never text taken from the URL. */
export const moveErrorMessage = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(MOVE_ERRORS, code) ? MOVE_ERRORS[code as MoveErrorCode] : null;

/** "Moved {name} to {stage}" for `?moved=<stage>`; null for a missing or unknown stage. The page supplies the name. */
export const movedNotice = (stage: string | undefined, name: string): string | null => (isDealStage(stage) ? movedMessage(name, stage) : null);

/** Pages a move may return to. `/people/<id>` (the Stitch Board) is allowed too. */
export const MOVE_BACK_PATHS: readonly string[] = ["/pipeline", "/", "/revival", "/people"];
export const DEFAULT_MOVE_BACK = "/pipeline";
const PERSON_PATH = /^\/people\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BACK_CHARS = 500;
/** Query keys the action sets itself, so an old notice or error in `back` is dropped. */
const OWN_KEYS = ["moved", "deal", "error"];
const BASE = "https://same-site.invalid";

/**
 * The `back` field as a same-site relative path from the allow-list, keeping its query (the board's stage, chip and search
 * filters, CR1-R30.3) without the action's own keys. Anything else (absolute or protocol-relative URLs, backslashes, unknown
 * paths, a fragment, over 500 characters) falls back to /pipeline.
 */
export function safeBack(v: unknown): string {
  if (typeof v !== "string" || v.length === 0 || v.length > MAX_BACK_CHARS) return DEFAULT_MOVE_BACK;
  if (!v.startsWith("/") || v.startsWith("//") || /[\\\s]/.test(v) || v.includes("#")) return DEFAULT_MOVE_BACK;
  let u: URL;
  try {
    u = new URL(v, BASE);
  } catch {
    return DEFAULT_MOVE_BACK;
  }
  if (u.origin !== BASE || !(MOVE_BACK_PATHS.includes(u.pathname) || PERSON_PATH.test(u.pathname))) return DEFAULT_MOVE_BACK;
  for (const k of OWN_KEYS) u.searchParams.delete(k);
  const q = u.searchParams.toString();
  return q ? `${u.pathname}?${q}` : u.pathname;
}

/** `path` (from safeBack) with extra query values. */
export function withQuery(path: string, add: Record<string, string>): string {
  const u = new URL(path, BASE);
  for (const [k, v] of Object.entries(add)) u.searchParams.set(k, v);
  return `${u.pathname}?${u.searchParams.toString()}`;
}

export interface MoveForm {
  to?: unknown;
  back?: unknown;
}

export interface MoveActionDeps {
  /** moveStage on the signed-in member's workspace transaction. */
  move(opportunityId: string, to: DealStage): Promise<MoveResult>;
}

export interface MoveActionResult {
  location: string;
  error?: string;
}

/** The caller has already checked the same-site rule and the session. */
export async function moveAction(deps: MoveActionDeps, opportunityId: string, form: MoveForm): Promise<MoveActionResult> {
  const back = safeBack(form.back);
  const fail = (code: MoveErrorCode): MoveActionResult => ({ location: withQuery(back, { error: code }), error: MOVE_ERRORS[code] });
  if (form.to === "quiet") return fail("quiet");
  if (!isDealStage(form.to)) return fail("bad_stage");
  const to = form.to;
  let r: MoveResult;
  try {
    r = await deps.move(opportunityId, to);
  } catch {
    return fail("unavailable");
  }
  if (!r.ok) return fail(r.code);
  return { location: withQuery(back, { moved: r.to, deal: r.opportunityId }) };
}
