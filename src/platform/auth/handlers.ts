// Request handling for /api/auth/* (task 11.1), pure so it runs under node:test without Next.js.
// A form POST goes in; a 303 redirect with an optional Set-Cookie comes out. Failures redirect back to the page with ?error=<code>.
import { ipKeyOf, type RateLimiter } from "../security/rate-limit.ts";
import { HASH_BUSY_MESSAGES, PasswordHashBusy, type HashBusyAction } from "./password.ts";
import { clearSessionCookie, sessionCookie, tokenFromCookieHeader, type SessionInfo } from "./session.ts";
import { AuthRefusal, REFUSAL_MESSAGES, currentSession, normaliseEmail, signIn, signOut, signUp, type AuthDeps, type RefusalCode } from "./signup.ts";

export const AFTER_SIGN_IN = "/";
export const RATE_LIMITED_CODE = "rate_limited";
export const SERVER_ERROR_CODE = "server";
export const NO_ADDRESS_CODE = "no_address";
export const ACCOUNT_READY_NOTICE = "account_ready";
/** The /signin notice after a password reset (CR2-R18.3, src/platform/auth/reset.ts). */
export const PASSWORD_RESET_NOTICE = "password_reset";
/** The fixed code /api/auth/signup answers while SIGNUP_OPEN is false (CR2-R8.2, D5). */
export const SIGNUP_CLOSED_CODE = "signup_closed";

export const PAGE_MESSAGES: Readonly<Record<RefusalCode | typeof RATE_LIMITED_CODE | typeof SERVER_ERROR_CODE | typeof NO_ADDRESS_CODE | typeof SIGNUP_CLOSED_CODE, string>> = {
  ...REFUSAL_MESSAGES,
  rate_limited: "Too many tries from this address. Wait a minute, then try again.",
  no_address: "We could not tell where this request came from, so it was not tried. Try again in a moment.",
  server: "Something went wrong on our side and nothing was saved. Try again in a moment.",
  signup_closed: "Sign-up is closed for now, so no account was made. New accounts are by invitation; see below for how to ask for one.",
};

/** Looks up the text for an ?error= value; unknown values give null, so nothing from the URL is ever shown. */
export function messageForCode(code: string | null | undefined): string | null {
  return code && Object.hasOwn(PAGE_MESSAGES, code) ? PAGE_MESSAGES[code as keyof typeof PAGE_MESSAGES] : null;
}

/** Notices shown on /signin after a redirect. Same lookup rule as error codes: only known values become text. */
export const NOTICE_MESSAGES: Readonly<Record<typeof ACCOUNT_READY_NOTICE | typeof PASSWORD_RESET_NOTICE, string>> = {
  // The same text whether the email was new or already registered, so the page does not reveal which.
  account_ready: "Thanks. If this email can be used for a new account, the account is ready. Sign in with your email and password.",
  password_reset: "Your password was changed and this account was signed out on every device. Sign in with the new password.",
};

export function noticeForCode(code: string | null | undefined): string | null {
  return code && Object.hasOwn(NOTICE_MESSAGES, code) ? NOTICE_MESSAGES[code as keyof typeof NOTICE_MESSAGES] : null;
}

/**
 * A 303 redirect, or the busy answer (503) when password hashing is full (CR2-R35.1). For a 503, `location` is the page the
 * form was on and is not sent; `busy` carries the fixed words and the Retry-After seconds. Make a 503 only with busyAnswer.
 */
export interface AuthResponse {
  status: 303 | 503;
  location: string;
  setCookie?: string;
  busy?: { text: string; retryAfterSeconds: number };
}

/** The busy answer for `action`: 503 with fixed words and Retry-After, never a 500 and never "wrong password". */
export function busyAnswer(page: string, action: HashBusyAction, e: PasswordHashBusy = new PasswordHashBusy()): AuthResponse {
  return { status: 503, location: page, busy: { text: HASH_BUSY_MESSAGES[action], retryAfterSeconds: e.retryAfterSeconds } };
}

/**
 * The HTTP answer of an AuthResponse, for the route handlers (toResponse in src/auth-server.ts). The busy answer is plain text,
 * so a browser that posted the form shows the words; going back keeps the form.
 */
export function authHttpResponse(r: AuthResponse): Response {
  if (r.status === 503 && r.busy) {
    const busy = new Headers({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Retry-After": String(r.busy.retryAfterSeconds) });
    return new Response(r.busy.text, { status: 503, headers: busy });
  }
  const headers = new Headers({ Location: r.location, "Cache-Control": "no-store" });
  if (r.setCookie) headers.append("Set-Cookie", r.setCookie);
  return new Response(null, { status: 303, headers });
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
  /** Sign-in only: where to return after sign-in; used only when safeNext accepts it (CR2-R12.3). */
  next?: unknown;
}

export interface AuthRequest {
  form: AuthForm;
  /** Null when the request carried no usable client address; the request is then refused (fail closed). */
  ip: string | null;
}

const fail = (page: string, code: string): AuthResponse => ({ status: 303, location: `${page}${page.includes("?") ? "&" : "?"}error=${code}` });

/** A same-site path to return to after sign-in (CR2-R12.3): /capture/<uuid>, /events or /events/<uuid> only; anything else is null. */
export function safeNext(v: unknown): string | null {
  return typeof v === "string" && /^\/(?:capture\/[0-9a-f-]{36}|events(?:\/[0-9a-f-]{36})?)$/i.test(v) ? v : null;
}

async function guarded(deps: AuthHandlerDeps, page: string, action: HashBusyAction, req: AuthRequest, run: () => Promise<AuthResponse>): Promise<AuthResponse> {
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
    if (e instanceof PasswordHashBusy) {
      deps.log?.("auth: password hashing busy", { action });
      return busyAnswer(page, action, e);
    }
    // The error name only: its message could carry the email or a connection string.
    deps.log?.("auth: unexpected failure", { error: e instanceof Error ? e.name : "unknown" });
    return fail(page, SERVER_ERROR_CODE);
  }
}

export function handleSignIn(deps: AuthHandlerDeps, req: AuthRequest): Promise<AuthResponse> {
  const next = safeNext(req.form.next);
  const page = next ? `/signin?next=${encodeURIComponent(next)}` : "/signin";
  return guarded(deps, page, "signin", req, async () => {
    const r = await signIn(deps, { email: req.form.email, password: req.form.password });
    return { status: 303, location: next ?? AFTER_SIGN_IN, setCookie: sessionCookie(r.session.token, r.session.expiresAt) };
  });
}

/** The one sign-up rule (CR2-R8.2, D5): SIGNUP_OPEN, read through signUpOpen() in src/auth-server.ts. */
export interface SignUpRule {
  open: boolean;
}

/**
 * Sends the person to /signin with the same notice whether the email was new or already registered; no cookie is set.
 * While sign-up is closed it refuses with SIGNUP_CLOSED_CODE before anything else: no account, no store call, no count.
 */
export function handleSignUp(deps: AuthHandlerDeps, req: AuthRequest, rule: SignUpRule): Promise<AuthResponse> {
  if (!rule.open) return Promise.resolve(fail("/signup", SIGNUP_CLOSED_CODE));
  return guarded(deps, "/signup", "signup", req, async () => {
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

/**
 * Refuses a form post from another site (CR2-R8.5). A browser that marks the request `Sec-Fetch-Site: cross-site` is refused
 * whatever the Origin says. An Origin header must name the Host. `Origin: null` (an opaque origin: a privacy setting, a
 * sandboxed frame, a redirect) passes only when the browser also says `Sec-Fetch-Site: same-origin`. With no Origin header
 * at all (an older browser, or a client that is not a browser and so carries no ambient cookie), the request passes.
 * `secFetchSite` defaults to null so a caller that does not pass it keeps the stricter reading of `Origin: null`.
 */
export function isSameOrigin(origin: string | null, host: string | null, secFetchSite: string | null = null): boolean {
  if (secFetchSite === "cross-site") return false;
  if (origin === null) return true;
  if (origin === "null") return secFetchSite === "same-origin";
  try {
    return host !== null && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** The headers a same-origin check reads; a Request's `headers` fits. */
export interface OriginHeaders {
  get(name: string): string | null;
}

/** isSameOrigin on a request's own Origin, Host and Sec-Fetch-Site headers: the one check every POST route uses. */
export function isSameOriginRequest(headers: OriginHeaders): boolean {
  return isSameOrigin(headers.get("origin"), headers.get("host"), headers.get("sec-fetch-site"));
}
