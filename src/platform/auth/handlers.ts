// Request handling for /api/auth/* (task 11.1), pure so it runs under node:test without Next.js.
// A form POST goes in; a 303 redirect with an optional Set-Cookie comes out. Failures redirect back to the page with ?error=<code>.
import { ipKeyOf, type RateLimiter } from "../security/rate-limit.ts";
import { clearSessionCookie, sessionCookie, tokenFromCookieHeader } from "./session.ts";
import { AuthRefusal, REFUSAL_MESSAGES, signIn, signOut, signUp, type AuthDeps, type RefusalCode } from "./signup.ts";

export const AFTER_SIGN_IN = "/";
export const RATE_LIMITED_CODE = "rate_limited";
export const SERVER_ERROR_CODE = "server";

export const PAGE_MESSAGES: Readonly<Record<RefusalCode | typeof RATE_LIMITED_CODE | typeof SERVER_ERROR_CODE, string>> = {
  ...REFUSAL_MESSAGES,
  rate_limited: "Too many tries from this address. Wait a minute, then try again.",
  server: "Something went wrong on our side and nothing was saved. Try again in a moment.",
};

/** Looks up the text for an ?error= value; unknown values give null, so nothing from the URL is ever shown. */
export function messageForCode(code: string | null | undefined): string | null {
  return code && Object.hasOwn(PAGE_MESSAGES, code) ? PAGE_MESSAGES[code as keyof typeof PAGE_MESSAGES] : null;
}

export interface AuthResponse {
  status: 303;
  location: string;
  setCookie?: string;
}

export interface AuthHandlerDeps extends AuthDeps {
  /** Limits attempts per client address. Sign-in and sign-up each get their own limiter. */
  limiter: RateLimiter;
  log?: (message: string, fields: Record<string, string>) => void;
}

export interface AuthForm {
  email?: unknown;
  password?: unknown;
  workspaceName?: unknown;
}

export interface AuthRequest {
  form: AuthForm;
  ip: string;
}

const fail = (page: string, code: string): AuthResponse => ({ status: 303, location: `${page}?error=${code}` });

async function guarded(deps: AuthHandlerDeps, page: string, req: AuthRequest, run: () => Promise<AuthResponse>): Promise<AuthResponse> {
  if (!deps.limiter.hit(`ip:${ipKeyOf(req.ip)}`).allowed) return fail(page, RATE_LIMITED_CODE);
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

export function handleSignUp(deps: AuthHandlerDeps, req: AuthRequest): Promise<AuthResponse> {
  return guarded(deps, "/signup", req, async () => {
    const r = await signUp(deps, { email: req.form.email, password: req.form.password, workspaceName: req.form.workspaceName });
    return { status: 303, location: AFTER_SIGN_IN, setCookie: sessionCookie(r.session.token, r.session.expiresAt) };
  });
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
