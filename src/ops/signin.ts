// Operator sign-in and sign-out (CR1-R53.1, CR1-R53.2), pure: storage, limiters, key and time are passed in, so this runs
// under node:test without Next.js or Postgres. A form POST goes in; a 404, a plain 403 refusal or a 303 redirect comes out.
//
// The checks run in this order, and each stops the request:
//   1. the console is on (opsEnabled), else 404 as for any unknown path;
//   2. the source address is on OPS_ALLOWED_CIDRS (when set), else the plain address refusal;
//   3. the rate limits per address and per email (OPS_SIGNIN_LIMITS);
//   4. the email is on OPS_ALLOWED_EMAILS;
//   5. the password (the scrypt helper of workspace users);
//   6. the TOTP code, with the replay guard.
// Steps 4 to 6 fail with one message (`failed`), so the page never says whether an email is an operator. For an email off
// the list, an unknown email and a disabled operator, a decoy hash is still verified so the time taken is about the same.
// When password hashing is full (2 running, 16 waiting; CR2-R35.1) step 5 answers 503 with Retry-After and fixed words
// (HASH_BUSY_MESSAGES.ops_signin) for every email alike, before the TOTP code is read, so the code is not spent.
// Middleware (src/ops/zone.ts) already answers 1 and 2 for every zone path; the handlers check again, because they act.
import {
  hashPassword,
  HASH_BUSY_MESSAGES,
  PASSWORD_HASHING,
  PASSWORD_MAX_LENGTH,
  PasswordHashBusy,
  verifyPassword,
  DEFAULT_PARAMS,
  type HashLimiter,
  type ScryptParams,
} from "../platform/auth/password.ts";
import { addressAllowed, type CidrRule } from "./cidr.ts";
import { openSecret } from "./secret-box.ts";
import {
  checkOpsSignIn,
  clearOpsSessionCookies,
  emailAllowed,
  hashOpsToken,
  newOpsSession,
  normaliseOpsEmail,
  OPS_HARD_LIMIT_MS,
  opsSessionCookies,
  opsTokenFromCookieHeader,
  type OpsSignInLimiters,
} from "./session-rules.ts";
import { verifyTotp } from "./totp.ts";
import { OPS_ADDRESS_REFUSAL, OPS_HOME_PATH, OPS_SIGNIN_PATH } from "./zone.ts";
import type { OpsAuthStore } from "./auth-store.ts";

export { OPS_ADDRESS_REFUSAL, OPS_HOME_PATH, OPS_SIGNIN_PATH } from "./zone.ts";

export type OpsErrorCode = "failed" | "rate_limited" | "no_address" | "server";
export type OpsNoticeCode = "signed_out" | "session_ended";

/** Text for each ?error= code on /ops/signin. Unknown codes show nothing, so no text from the URL is ever shown. */
export const OPS_ERROR_MESSAGES: Readonly<Record<OpsErrorCode, string>> = {
  // One message for a wrong email, password or code, so the page does not say which was wrong or whether the email exists.
  failed: "The email, password or code is not right. Check all three and try again with a new code.",
  rate_limited: "Too many sign-in tries from this address or for this email. Wait 15 minutes, then try again.",
  no_address: "We could not tell where this request came from, so it was not tried. Try again in a moment.",
  server: "Something went wrong on our side and you are not signed in. Try again in a moment.",
};

/** Text for each ?notice= code on /ops/signin. */
export const OPS_NOTICE_MESSAGES: Readonly<Record<OpsNoticeCode, string>> = {
  signed_out: "You are signed out of the operator console.",
  session_ended: "Your operator session ended, because it was unused for 30 minutes or 8 hours passed since sign-in. Sign in again.",
};

export function opsErrorMessage(code: string | null | undefined): string | null {
  return code && Object.hasOwn(OPS_ERROR_MESSAGES, code) ? OPS_ERROR_MESSAGES[code as OpsErrorCode] : null;
}

export function opsNoticeMessage(code: string | null | undefined): string | null {
  return code && Object.hasOwn(OPS_NOTICE_MESSAGES, code) ? OPS_NOTICE_MESSAGES[code as OpsNoticeCode] : null;
}

export type OpsResponse =
  | { status: 404 }
  | { status: 403; body: string }
  | { status: 503; body: string; retryAfterSeconds: number }
  | { status: 303; location: string; setCookies: string[] };

export const OPS_NOT_FOUND: OpsResponse = { status: 404 };
export const OPS_ADDRESS_REFUSED: OpsResponse = { status: 403, body: OPS_ADDRESS_REFUSAL };

const toSignIn = (query: string, setCookies: string[] = []): OpsResponse => ({ status: 303, location: `${OPS_SIGNIN_PATH}?${query}`, setCookies });
const fail = (code: OpsErrorCode): OpsResponse => toSignIn(`error=${code}`);

export interface OpsZoneSettings {
  /** opsEnabled(config). */
  enabled: boolean;
  /** parseCidrList(OPS_ALLOWED_CIDRS); empty allows every address. */
  cidrs: readonly CidrRule[];
}

/** Steps 1 and 2 for any zone request: null when it may go on, else the response. */
export function opsZoneGate(zone: OpsZoneSettings, ip: string | null): OpsResponse | null {
  if (!zone.enabled) return OPS_NOT_FOUND;
  if (!addressAllowed(ip, zone.cidrs)) return OPS_ADDRESS_REFUSED;
  return null;
}

export interface OpsSignInDeps extends OpsZoneSettings {
  allowedEmails: readonly string[];
  limiters: OpsSignInLimiters;
  store: Pick<OpsAuthStore, "findOperator" | "openSession">;
  /** secretBoxKey(OPS_TOTP_KEY). */
  totpKey: Buffer;
  now: () => Date;
  /** Defaults to DEFAULT_PARAMS; tests pass cheap ones. */
  params?: ScryptParams;
  /** Defaults to the process's PASSWORD_HASHING (CR2-R35.1); tests pass their own. */
  hashLimiter?: HashLimiter;
  /** Reason codes only: never the email, the password, the code or the address. */
  log?: (message: string, fields: Record<string, string>) => void;
}

export interface OpsSignInForm {
  email?: unknown;
  password?: unknown;
  code?: unknown;
}

export interface OpsSignInRequest {
  form: OpsSignInForm;
  /** Null when the request carried no usable client address. */
  ip: string | null;
}

const decoys = new Map<string, Promise<string>>();
/**
 * Verified against when there is no usable operator, so a refusal at step 4 costs about the same time as one at step 5. A
 * refused attempt (PasswordHashBusy) is not kept, so the next sign-in makes it again.
 */
function decoyHash(params: ScryptParams, limiter: HashLimiter): Promise<string> {
  const key = `${params.N}:${params.r}:${params.p}`;
  let h = decoys.get(key);
  if (!h) {
    const made = hashPassword("decoy operator password, never matches", params, limiter);
    decoys.set(key, made);
    made.catch(() => {
      if (decoys.get(key) === made) decoys.delete(key);
    });
    h = made;
  }
  return h;
}

export async function handleOpsSignIn(deps: OpsSignInDeps, req: OpsSignInRequest): Promise<OpsResponse> {
  const gate = opsZoneGate(deps, req.ip);
  if (gate) return gate;
  if (req.ip === null || req.ip.trim() === "") return fail("no_address");
  if (!checkOpsSignIn(deps.limiters, req.ip, req.form.email).allowed) {
    deps.log?.("ops sign-in refused", { reason: "rate_limited" });
    return fail("rate_limited");
  }
  const params = deps.params ?? DEFAULT_PARAMS;
  const limiter = deps.hashLimiter ?? PASSWORD_HASHING;
  const refuse = (reason: string): OpsResponse => {
    deps.log?.("ops sign-in refused", { reason });
    return fail("failed");
  };
  try {
    const email = normaliseOpsEmail(req.form.email);
    const password = typeof req.form.password === "string" && req.form.password.length <= PASSWORD_MAX_LENGTH ? req.form.password : "";
    const listed = email !== null && emailAllowed(email, deps.allowedEmails);
    const operator = listed ? await deps.store.findOperator(email) : null;
    const usable = operator !== null && !operator.disabled;
    const passwordOk = await verifyPassword(password, usable ? operator.passwordHash : await decoyHash(params, limiter), limiter);
    if (!listed) return refuse("not_listed");
    if (!usable) return refuse(operator === null ? "unknown" : "disabled");
    if (!passwordOk) return refuse("password");
    const now = deps.now();
    const totp = verifyTotp(openSecret(deps.totpKey, operator.totpSecretBox, operator.email), req.form.code, now.getTime(), operator.totpLastStep);
    if (!totp.ok) return refuse(`code_${totp.reason}`);
    const session = newOpsSession();
    const opened = await deps.store.openSession({
      operatorId: operator.id,
      tokenHash: session.tokenHash,
      step: totp.step,
      now,
      expiresAt: new Date(now.getTime() + OPS_HARD_LIMIT_MS),
    });
    if (!opened.ok) return refuse("code_replayed");
    return { status: 303, location: OPS_HOME_PATH, setCookies: opsSessionCookies(session.token) };
  } catch (e) {
    if (e instanceof PasswordHashBusy) {
      deps.log?.("ops sign-in refused", { reason: "hashing_busy" });
      return { status: 503, body: HASH_BUSY_MESSAGES.ops_signin, retryAfterSeconds: e.retryAfterSeconds };
    }
    // The error name only: its message could carry the email or a connection string.
    deps.log?.("ops sign-in failed", { error: e instanceof Error ? e.name : "unknown" });
    return fail("server");
  }
}

export interface OpsSignOutDeps extends OpsZoneSettings {
  store: Pick<OpsAuthStore, "signOut">;
  now: () => Date;
  log?: (message: string, fields: Record<string, string>) => void;
}

/** Revokes the session behind the cookie (with its audit row), clears both cookies and shows the sign-in page. */
export async function handleOpsSignOut(deps: OpsSignOutDeps, req: { cookieHeader: string | null; ip: string | null }): Promise<OpsResponse> {
  const gate = opsZoneGate(deps, req.ip);
  if (gate) return gate;
  const token = opsTokenFromCookieHeader(req.cookieHeader);
  try {
    if (token !== null) await deps.store.signOut(hashOpsToken(token), deps.now());
  } catch (e) {
    deps.log?.("ops sign-out failed", { error: e instanceof Error ? e.name : "unknown" });
    return toSignIn("error=server");
  }
  return toSignIn("notice=signed_out", clearOpsSessionCookies());
}
