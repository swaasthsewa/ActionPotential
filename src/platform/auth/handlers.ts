// Request handling for /api/auth/* (task 11.1), pure so it runs under node:test without Next.js.
// A form POST goes in; a 303 redirect with an optional Set-Cookie comes out. Failures redirect back to the page with ?error=<code>.
import { ipKeyOf, type RateLimiter } from "../security/rate-limit.ts";
import { clearSessionCookie, sessionCookie, tokenFromCookieHeader, type SessionInfo } from "./session.ts";
import { AuthRefusal, REFUSAL_MESSAGES, currentSession, normaliseEmail, signIn, signOut, signUp, type AuthDeps, type RefusalCode } from "./signup.ts";

export const AFTER_SIGN_IN = "/";
export const RATE_LIMITED_CODE = "rate_limited";
export const SERVER_ERROR_CODE = "server";
export const NO_ADDRESS_CODE = "no_address";
export const ACCOUNT_READY_NOTICE = "account_ready";

export const PAGE_MESSAGES: Readonly<Record<RefusalCode | typeof RATE_LIMITED_CODE | typeof SERVER_ERROR_CODE | typeof NO_ADDRESS_CODE, string>> = {
  ...REFUSAL_MESSAGES,
  rate_limited: "Too many tries from this address. Wait a minute, then try again.",
  no_address: "We could not tell where this request came from, so it was not tried. Try again in a moment.",
  server: "Something went wrong on our side and nothing was saved. Try again in a moment.",
};

/** Looks up the text for an ?error= value; unknown values give null, so nothing from the URL is ever shown. */
export function messageForCode(code: string | null | undefined): string | null {
  return code && Object.hasOwn(PAGE_MESSAGES, code) ? PAGE_MESSAGES[code as keyof typeof PAGE_MESSAGES] : null;
}

/** Notices shown on /signin after a redirect. Same lookup rule as error codes: only known values become text. */
export const NOTICE_MESSAGES: Readonly<Record<typeof ACCOUNT_READY_NOTICE, string>> = {
  // The same text whether the email was new or already registered, so the page does not reveal which.
  account_ready: "Thanks. If this email can be used for a new account, the account is ready. Sign in with your email and password.",
};

export function noticeForCode(code: string | null | undefined): string | null {
  return code && Object.hasOwn(NOTICE_MESSAGES, code) ? NOTICE_MESSAGES[code as keyof typeof NOTICE_MESSAGES] : null;
}

export interface AuthResponse {
  status: 303;
  location: string;
  setCookie?: string;
}

export interface AuthHandlerDeps extends AuthDeps {
  /** Limits attempts per client address. Sign-in and sign-up each get their own limiter. */
  limiter: RateLimiter;
  /** Sign-in only: limits attempts per email, so rotating addresses does not give unlimited guesses at one account. */
  emailLimiter?: RateLimiter;
  log?: (message: string, fields: Record<string, string>) => void;
}

export interface AuthForm {
  email?: unknown;
  password?: unknown;
  workspaceName?: unknown;
}

export interface AuthRequest {
  form: AuthForm;
  /** Null when the request carried no usable client address; the request is then refused (fail closed). */
  ip: string | null;
}

const fail = (page: string, code: string): AuthResponse => ({ status: 303, location: `${page}?error=${code}` });

async function guarded(deps: AuthHandlerDeps, page: string, req: AuthRequest, run: () => Promise<AuthResponse>): Promise<AuthResponse> {
  if (req.ip === null || req.ip.trim() === "") {
    deps.log?.("auth: request without a client address refused", {});
    return fail(page, NO_ADDRESS_CODE);
  }
  if (!deps.limiter.hit(`ip:${ipKeyOf(req.ip)}`).allowed) return fail(page, RATE_LIMITED_CODE);
  if (deps.emailLimiter) {
    let email: string | null = null;
    try {
      email = normaliseEmail(req.form.email);
    } catch {
      // Not an email shape: signIn refuses it without touching an account, so there is nothing to count against.
    }
    if (email !== null && !deps.emailLimiter.hit(`email:${email}`).allowed) return fail(page, RATE_LIMITED_CODE);
  }
  try {
    return await run();
  } catch (e) {
    if (e instanceof AuthRefusal) return fail(page, e.code);
    // The error name only: its message could carry the email or a connection string.
    deps.log?.("auth: unexpected failure", { error: e instanceof Error ? e.name : "unknown" });
    return fail(page, SERVER_ERROR_CODE);
  }
}

export function handleSignIn(deps: AuthHandlerDeps, req: AuthRequest): Promise<AuthResponse> {
  return guarded(deps, "/signin", req, async () => {
    const r = await signIn(deps, { email: req.form.email, password: req.form.password });
    return { status: 303, location: AFTER_SIGN_IN, setCookie: sessionCookie(r.session.token, r.session.expiresAt) };
  });
}

/** Sends the person to /signin with the same notice whether the email was new or already registered; no cookie is set. */
export function handleSignUp(deps: AuthHandlerDeps, req: AuthRequest): Promise<AuthResponse> {
  return guarded(deps, "/signup", req, async () => {
    await signUp(deps, { email: req.form.email, password: req.form.password, workspaceName: req.form.workspaceName });
    return { status: 303, location: `/signin?notice=${ACCOUNT_READY_NOTICE}` };
  });
}

/** For pages and route handlers behind sign-in: the session behind the Cookie header, or where to send the person. */
export async function sessionGate(deps: AuthDeps, cookieHeader: string | null): Promise<{ ok: true; session: SessionInfo } | { ok: false; redirect: string }> {
  const session = await currentSession(deps, tokenFromCookieHeader(cookieHeader));
  return session ? { ok: true, session } : { ok: false, redirect: "/signin" };
}

export async function handleSignOut(deps: AuthDeps, cookieHeader: string | null): Promise<AuthResponse> {
  await signOut(deps, tokenFromCookieHeader(cookieHeader));
  return { status: 303, location: "/signin", setCookie: clearSessionCookie() };
}

/** Refuses a form post from another site: when an Origin header is present, its host must equal the Host header. */
export function isSameOrigin(origin: string | null, host: string | null): boolean {
  if (origin === null) return true;
  try {
    return host !== null && new URL(origin).host === host;
  } catch {
    return false;
  }
}
