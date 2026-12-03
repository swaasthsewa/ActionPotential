// The invite accept page /invite/[token] and its POST route (CR-01 task 52.2, original task 38; AC-R1.4a, AC-R1.4b, AC-R1.5,
// AC-R25.4). Pure: storage sits behind InviteStore (src/views/invite-accept-store.ts), sign-in and sessions behind the AuthStore
// of src/platform/auth, time is injected.
// The page finds the invite through resolve_public_token and reads it under the workspace's RLS. A person who is not signed in
// either creates an account for the invited email (it joins the inviting workspace, and no workspace of its own is made) or
// signs in with an existing account; then they join with the invited role and are signed in. An expired, used or revoked link
// is refused and the page says which (AC-R1.5). Every refusal is a fixed code in ?error=, mapped to fixed words here.
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, DEFAULT_PARAMS, hashPassword, PASSWORD_HASHING, PasswordHashBusy } from "../platform/auth/password.ts";
import { AuthRefusal, REFUSAL_MESSAGES, signIn, type AuthDeps } from "../platform/auth/signup.ts";
import { busyAnswer, PAGE_MESSAGES, type AuthResponse } from "../platform/auth/handlers.ts";
import { newSession, sessionCookie } from "../platform/auth/session.ts";
import { ipKeyOf, type RateLimiter } from "../platform/security/rate-limit.ts";
import { hashToken } from "../platform/security/tokens.ts";
import type { Role } from "../platform/auth/roles.ts";
import { dayLabel } from "./day-label.ts";
import { DEMO_INVITE_NOTE, ROLE_LABELS, ROLE_OPTIONS } from "./admin-members.ts";
import { INVITE_PATH, INVITE_TOKEN_SHAPE } from "./invite-link.ts";

export type InviteState = "open" | "expired" | "used" | "revoked";

export interface InviteLookup {
  state: InviteState;
  workspaceName: string;
  email: string;
  role: Role;
  expiresAt: string;
  demo: boolean;
}

/** The status words of invite_create_account and accept_invite (migration 0028). */
export const ACCEPT_STATUSES = [
  "joined",
  "unknown",
  "expired",
  "used",
  "revoked",
  "email_taken",
  "wrong_account",
  "already_member",
  "other_workspace",
  "demo_new_account_only",
] as const;
export type AcceptStatus = (typeof ACCEPT_STATUSES)[number];
export const isAcceptStatus = (v: unknown): v is AcceptStatus => typeof v === "string" && (ACCEPT_STATUSES as readonly string[]).includes(v);

/** Port. */
export interface InviteStore {
  /** Null for a token that names no invite. */
  lookup(tokenHash: Buffer): Promise<InviteLookup | null>;
  /** Creates the account for the invited email and joins it, in one definer call. */
  createAccount(tokenHash: Buffer, passwordHash: string): Promise<{ status: AcceptStatus; userId: string | null }>;
  /** An existing, signed-in account joins. */
  accept(tokenHash: Buffer, userId: string): Promise<AcceptStatus>;
}

export const validInviteToken = (token: string): boolean => INVITE_TOKEN_SHAPE.test(token);
export const invitePagePath = (token: string): string => `${INVITE_PATH}${validInviteToken(token) ? token : "invalid"}`;
export const inviteActionPath = (token: string): string => `/api${INVITE_PATH}${token}`;

// ─── Fixed words ───

const STATE_TEXT: Readonly<Record<InviteState | "unknown", { title: string; message: string }>> = {
  unknown: {
    title: "This invite link does not work",
    message: "The link is not valid. Check that you copied all of it, or ask the owner who invited you for a new one.",
  },
  expired: {
    title: "This invite has expired",
    message: "Invite links work for 7 days and this one has run out. Ask the owner who invited you for a new one.",
  },
  used: {
    title: "This invite was already used",
    message: "Each invite link works once and this one has been used. If it was you, sign in. If not, ask the owner for a new one.",
  },
  revoked: {
    title: "This invite was withdrawn",
    message: "The owner withdrew this invite, so it no longer works. Ask them for a new one if you still need to join.",
  },
  open: { title: "", message: "" },
};

export const INVITE_ERRORS: Readonly<Record<string, string>> = {
  password_short: REFUSAL_MESSAGES.password_short,
  password_long: REFUSAL_MESSAGES.password_long,
  credentials: REFUSAL_MESSAGES.credentials,
  rate_limited: PAGE_MESSAGES.rate_limited,
  no_address: PAGE_MESSAGES.no_address,
  server: PAGE_MESSAGES.server,
  bad_request: "That request was not complete, so nothing was changed. Try again from this page.",
  unknown: STATE_TEXT.unknown.message,
  expired: STATE_TEXT.expired.message,
  used: STATE_TEXT.used.message,
  revoked: STATE_TEXT.revoked.message,
  email_taken: "This email already has an account. Use Sign in and join below with that account's password.",
  wrong_account: "That account does not have the invited email, so it cannot use this invite.",
  already_member: "This account is already a member of this workspace. Sign in to open it.",
  other_workspace:
    "This account already belongs to another workspace, and an account can belong to one workspace for now. Ask the owner to invite an email that has no account.",
  demo_new_account_only:
    "Only a new account can join a demo copy, because the copy and its accounts are deleted after 24 hours. Ask the owner to invite an email that has no account.",
};

export const inviteErrorText = (code: string | undefined): string | null => (code && Object.hasOwn(INVITE_ERRORS, code) ? INVITE_ERRORS[code] : null);

// ─── The page ───

export interface InviteOpenView {
  workspaceName: string;
  email: string;
  roleLabel: string;
  roleHint: string;
  until: string;
  demoNote: string | null;
  action: string;
  passwordMin: number;
  passwordMax: number;
}

export interface InvitePageView {
  state: InviteState | "unknown" | "signed_in" | "error";
  title: string;
  message: string;
  /** The fixed text for ?error=, or null. */
  error: string | null;
  open: InviteOpenView | null;
  link: { label: string; href: string } | null;
}

/**
 * `lookup` is the invite, null when the token names none, or "error" when it could not be read. A signed-in visitor is asked
 * to sign out first, so an invite never joins the account that happens to be signed in on this browser.
 */
export function invitePageView(token: string, lookup: InviteLookup | null | "error", signedIn: boolean, query: { error?: string }): InvitePageView {
  const error = inviteErrorText(query.error);
  if (lookup === "error") {
    return { state: "error", title: "Join a workspace", message: "This invite could not be checked right now. Nothing was changed. Try again in a moment.", error: null, open: null, link: null };
  }
  if (!validInviteToken(token) || lookup === null) return { state: "unknown", ...STATE_TEXT.unknown, error: null, open: null, link: null };
  if (lookup.state !== "open") {
    return { state: lookup.state, ...STATE_TEXT[lookup.state], error: null, open: null, link: lookup.state === "used" ? { label: "Sign in", href: "/signin" } : null };
  }
  const title = `Join ${lookup.workspaceName}`;
  if (signedIn) {
    return {
      state: "signed_in",
      title,
      message: `You are signed in on this browser. Sign out, then open this link again to accept the invite for ${lookup.email}.`,
      error: null,
      open: null,
      link: null,
    };
  }
  const option = ROLE_OPTIONS.find((o) => o.value === lookup.role);
  return {
    state: "open",
    title,
    message: `${lookup.workspaceName} invited ${lookup.email} to join as ${ROLE_LABELS[lookup.role].toLowerCase()}. The link works until ${dayLabel(lookup.expiresAt.slice(0, 10))}.`,
    error,
    open: {
      workspaceName: lookup.workspaceName,
      email: lookup.email,
      roleLabel: ROLE_LABELS[lookup.role],
      roleHint: option?.hint ?? "",
      until: dayLabel(lookup.expiresAt.slice(0, 10)),
      demoNote: lookup.demo ? DEMO_INVITE_NOTE : null,
      action: inviteActionPath(token),
      passwordMin: PASSWORD_MIN_LENGTH,
      passwordMax: PASSWORD_MAX_LENGTH,
    },
    link: null,
  };
}

// ─── The POST route ───

export interface InviteAcceptDeps extends AuthDeps {
  invites: InviteStore;
  /** The sign-up limiter for mode=signup, the sign-in limiter for mode=signin: an invite gives no extra tries. */
  limiter: RateLimiter;
  /** Sign-in only: limits tries per email, as /api/auth/signin does. */
  emailLimiter?: RateLimiter;
  log?: (message: string, fields: Record<string, string>) => void;
}

export interface InviteAcceptRequest {
  token: string;
  form: { mode?: unknown; password?: unknown };
  ip: string | null;
}

export async function handleInviteAccept(deps: InviteAcceptDeps, req: InviteAcceptRequest): Promise<AuthResponse> {
  const page = invitePagePath(req.token);
  const fail = (code: string): AuthResponse => ({ status: 303, location: `${page}?error=${code}` });
  if (!validInviteToken(req.token)) return fail("unknown");
  if (req.ip === null || req.ip.trim() === "") {
    deps.log?.("invite: request without a client address refused", {});
    return fail("no_address");
  }
  if (!deps.limiter.hit(`ip:${ipKeyOf(req.ip)}`).allowed) return fail("rate_limited");
  const tokenHash = hashToken(req.token);
  try {
    if (req.form.mode === "signup") {
      const password = req.form.password;
      if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH) return fail("password_short");
      if (password.length > PASSWORD_MAX_LENGTH) return fail("password_long");
      // Busy hashing (CR2-R35.1) throws before the invite is used, so the same link works on the next try.
      const r = await deps.invites.createAccount(tokenHash, await hashPassword(password, deps.params ?? DEFAULT_PARAMS, deps.hashLimiter ?? PASSWORD_HASHING));
      if (r.status !== "joined" || r.userId === null) return fail(r.status === "joined" ? "server" : r.status);
      const session = newSession(deps.now());
      await deps.store.createSession(r.userId, session.tokenHash, session.expiresAt);
      return { status: 303, location: "/", setCookie: sessionCookie(session.token, session.expiresAt) };
    }
    if (req.form.mode === "signin") {
      const invite = await deps.invites.lookup(tokenHash);
      if (!invite) return fail("unknown");
      if (invite.state !== "open") return fail(invite.state);
      if (deps.emailLimiter && !deps.emailLimiter.hit(`email:${invite.email}`).allowed) return fail("rate_limited");
      let signed;
      try {
        signed = await signIn(deps, { email: invite.email, password: req.form.password });
      } catch (e) {
        if (e instanceof AuthRefusal) return fail("credentials");
        throw e;
      }
      const status = await deps.invites.accept(tokenHash, signed.userId);
      if (status !== "joined") {
        // The account did not join, so the session signIn made is ended rather than handed out.
        await deps.store.deleteSession(signed.session.tokenHash);
        return fail(status);
      }
      return { status: 303, location: "/", setCookie: sessionCookie(signed.session.token, signed.session.expiresAt) };
    }
    return fail("bad_request");
  } catch (e) {
    // signIn and hashPassword raise PasswordHashBusy when hashing is full: a 503 with fixed words, never "server" or "credentials".
    if (e instanceof PasswordHashBusy) {
      deps.log?.("invite: password hashing busy", {});
      return busyAnswer(page, "invite", e);
    }
    // The error name only: its message could carry the email or a connection string.
    deps.log?.("invite: unexpected failure", { error: e instanceof Error ? e.name : "unknown" });
    return fail("server");
  }
}
