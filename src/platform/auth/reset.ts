// Password reset (CR-02 task W2-A6; CR2-R18.1 to CR2-R18.4; design "Password reset (D1)"). Pure: storage sits behind
// ResetStore and OpsResetStore (src/platform/auth/reset-pg.ts, migration 0043), the sender behind the account mail port, time
// in the database. Three ways to get a link, one way to use it:
//   * "Forgot password" (/reset/request, POST /api/auth/reset/request): handleResetRequest. The answer never depends on
//     whether the address has an account: while the process's sender is the placeholder it answers "not set up" to every
//     request without looking the address up; otherwise it answers "on its way" to every request and does the lookup, the
//     hashed link and the mail in the background (deps.defer), so the answer also takes the same time either way.
//   * An owner's "Make a reset link" for a member (/admin Members, POST /api/auth/reset/issue): handleIssueMemberReset. The
//     issuer is checked again in SQL from their own session; never for themselves.
//   * An Operator's "Make a reset link" for a workspace owner (/ops Workspaces, a route of zone ZJ): issueOwnerResetLink.
//   * The link (/reset/<token>, POST /api/auth/reset/use): handleResetUse sets a new password under the sign-up rules, once,
//     within 30 minutes, ends every session of the account and signs the browser out.
// Issued links are shown once to the issuer in the URL fragment (#reset=<token>). Every issue, mail and use writes an audit row
// in SQL (the workspace audit_log, or ops_audit for an Operator). Tokens are 32 random bytes; only their SHA-256 is stored.
import { randomBytes } from "node:crypto";
import { hashToken } from "../security/tokens.ts";
import { ipKeyOf, type RateLimiter } from "../security/rate-limit.ts";
import type { AccountMail, AccountMailPort } from "../account-mail/contracts.ts";
import { hashPassword, DEFAULT_PARAMS, PASSWORD_HASHING, PasswordHashBusy, type HashLimiter, type ScryptParams } from "./password.ts";
import { clearSessionCookie } from "./session.ts";
import { AuthRefusal, checkNewPassword, normaliseEmail, REFUSAL_MESSAGES } from "./signup.ts";
import { busyAnswer, PASSWORD_RESET_NOTICE, type AuthResponse } from "./handlers.ts";
import type { Role } from "./roles.ts";
import { isResetToken, RESET_FRAGMENT_KEY, RESET_MINUTES, RESET_PATH, RESET_REQUEST_PATH, resetLink } from "./reset-link.ts";

export { RESET_FRAGMENT_KEY, RESET_MINUTES, RESET_PATH, RESET_REQUEST_PATH, RESET_TOKEN_SHAPE, isResetToken, resetLink, resetTokenFromHash } from "./reset-link.ts";

// ─── Tokens ───

export interface NewResetToken {
  /** Goes to the person (mail or the issuer's screen), never stored. */
  token: string;
  /** SHA-256 of the token: the only form stored. */
  hash: Buffer;
}

/** 256 random bits, base64url (43 characters). */
export function newResetToken(): NewResetToken {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

// ─── Store ports ───

export type ResetStatus = "open" | "used" | "expired" | "unknown";
export type UseStatus = "done" | "used" | "expired" | "unknown";
export type MemberIssueStatus = "issued" | "not_owner" | "not_found" | "self";
export type OwnerIssueRefusal = "not_operator" | "no_workspace" | "demo_copy" | "not_owner";

/** Port, on the ap_web_login auth pool (src/platform/auth/reset-pg.ts). Each call is one autocommitting definer function. */
export interface ResetStore {
  /** Stores a 'mail' link for an active account. Null for an unknown address, a removed member, or 3 links in 30 minutes. */
  request(email: string, tokenHash: Buffer): Promise<{ resetId: string; to: string } | null>;
  /** Writes the mail outcome's audit row. */
  mailed(resetId: string, sender: "simulator" | "live", sent: boolean): Promise<void>;
  /** The link's state; the account's email only while it is open. */
  status(tokenHash: Buffer): Promise<{ status: ResetStatus; email: string | null }>;
  /** Sets the password, uses the link, voids the account's other links and ends all its sessions. */
  use(tokenHash: Buffer, passwordHash: string): Promise<UseStatus>;
  /** The owner's issued link for a member; the owner is read from their own session in SQL. */
  issueForMember(sessionHash: string, memberId: string, tokenHash: Buffer): Promise<MemberIssueStatus>;
}

/** Port, on the ap_ops pool (src/platform/auth/reset-pg.ts): ops_issue_owner_reset, with its one ops_audit row. */
export interface OpsResetStore {
  issueForOwner(workspaceId: string, email: string, tokenHash: Buffer, operatorId: string): Promise<{ ok: true } | { ok: false; reason: OwnerIssueRefusal }>;
}

// ─── The mail ───

export const RESET_MAIL_SUBJECT = "Reset your ActionPotential password";

/** The one account mail (D1): plain text, to the account's own address, with the link as its only secret. */
export function passwordResetMail(to: string, link: string): AccountMail {
  return {
    kind: "password_reset",
    to,
    subject: RESET_MAIL_SUBJECT,
    text: [
      "Someone asked to reset the password of the ActionPotential account for this email address.",
      "",
      `To choose a new password, open this link within ${RESET_MINUTES} minutes:`,
      link,
      "",
      "The link works once. Using it signs this account out on every device.",
      "",
      "If you did not ask for this, ignore this mail. Your password stays the same.",
    ].join("\n"),
  };
}

// ─── Codes and words for /reset/request ───

export const REQUEST_DONE = {
  sent: "If that address has an account, a reset link is on its way.",
  sent_simulated:
    "If that address has an account, a reset link is on its way. This site runs in sandbox mode, so the mail is kept in a Simulated outbox and is not delivered. If no mail comes, ask your workspace owner for a reset link.",
  not_set_up: "Email is not set up for this site yet. Ask your workspace owner for a reset link.",
} as const;
export type RequestDoneCode = keyof typeof REQUEST_DONE;

export const REQUEST_ERRORS = {
  email: "Enter an email address like name@example.com.",
  rate_limited: "Too many reset requests. Wait a few minutes, then try again.",
  no_address: "We could not tell where this request came from, so it was not tried. Try again in a moment.",
  server: "Something went wrong on our side and nothing was sent. Try again in a moment.",
  link: "That reset link is not complete. Ask for a new one below.",
} as const;
export type RequestErrorCode = keyof typeof REQUEST_ERRORS;

// ─── Codes and words for /reset/<token> ───

export const LINK_STATES: Readonly<Record<Exclude<ResetStatus, "open">, string>> = {
  unknown: "This reset link is not right or no longer works. Ask for a new one.",
  used: "This reset link was already used, or a newer reset replaced it. Ask for a new one if you still need it.",
  expired: `This reset link is more than ${RESET_MINUTES} minutes old, so it no longer works. Ask for a new one.`,
};

export const USE_ERRORS = {
  password_short: REFUSAL_MESSAGES.password_short,
  password_long: REFUSAL_MESSAGES.password_long,
  rate_limited: "Too many tries from this address. Wait a minute, then try again.",
  no_address: "We could not tell where this request came from, so it was not tried. Try again in a moment.",
  server: "Something went wrong on our side and the password was not changed. Try again in a moment.",
} as const;
export type UseErrorCode = keyof typeof USE_ERRORS;


/** Only known codes become text, so nothing from a URL is ever shown. */
const lookup = <T extends Record<string, string>>(map: T, code: string | null | undefined): string | null =>
  code && Object.hasOwn(map, code) ? map[code as keyof T] : null;
export const requestDoneText = (code: string | null | undefined): string | null => lookup(REQUEST_DONE, code);
export const requestErrorText = (code: string | null | undefined): string | null => lookup(REQUEST_ERRORS, code);
export const useErrorText = (code: string | null | undefined): string | null => lookup(USE_ERRORS, code);

// ─── Handlers ───

export interface ResetMailer {
  /** The process's sender kind (sender.ts): the placeholder means no lookup and the "not set up" answer. */
  kind: AccountMailPort["kind"];
  /** sendAccountMail in production. */
  send(mail: AccountMail): Promise<void>;
}

export interface ResetRequestDeps {
  store: ResetStore;
  mail: ResetMailer;
  /** Per client address. */
  limiter: RateLimiter;
  /** Per email address, whether or not it has an account. */
  emailLimiter: RateLimiter;
  /** APP_BASE_URL: the mailed link never takes its host from the request. */
  baseUrl: string;
  /** Runs the lookup and the mail after the answer is decided; production does not wait for it, tests collect it. */
  defer: (task: Promise<void>) => void;
  newToken?: () => NewResetToken;
  log?: (message: string, fields: Record<string, string>) => void;
}

export interface ResetRequest {
  form: { email?: unknown };
  ip: string | null;
}

const at = (path: string, key: "done" | "error", code: string): AuthResponse => ({ status: 303, location: `${path}?${key}=${code}` });
const requestDone = (c: RequestDoneCode) => at(RESET_REQUEST_PATH, "done", c);
const requestFail = (c: RequestErrorCode) => at(RESET_REQUEST_PATH, "error", c);
const hasIp = (ip: string | null): ip is string => ip !== null && ip.trim() !== "";
const errName = (e: unknown): string => (e instanceof Error ? e.name : "unknown");

/** POST /api/auth/reset/request. The answer is one of three fixed notices, none of which depends on the address. */
export async function handleResetRequest(deps: ResetRequestDeps, req: ResetRequest): Promise<AuthResponse> {
  if (!hasIp(req.ip)) {
    deps.log?.("reset: request without a client address refused", {});
    return requestFail("no_address");
  }
  if (!deps.limiter.hit(`ip:${ipKeyOf(req.ip)}`).allowed) return requestFail("rate_limited");
  let email: string;
  try {
    email = normaliseEmail(req.form.email);
  } catch (e) {
    if (e instanceof AuthRefusal) return requestFail("email");
    throw e;
  }
  if (!deps.emailLimiter.hit(`email:${email}`).allowed) return requestFail("rate_limited");
  const kind = deps.mail.kind;
  if (kind === "placeholder") {
    // No sender: nothing is looked up or stored, so the answer cannot differ between addresses.
    deps.log?.("reset: asked while account mail is not set up", {});
    return requestDone("not_set_up");
  }
  // Nothing that depends on the address runs before the answer: a store failure is logged, never shown.
  deps.defer(lookUpAndMail(deps, kind, email));
  return requestDone(kind === "simulator" ? "sent_simulated" : "sent");
}

async function lookUpAndMail(deps: ResetRequestDeps, sender: "simulator" | "live", email: string): Promise<void> {
  const { token, hash } = (deps.newToken ?? newResetToken)();
  let hit: { resetId: string; to: string } | null;
  try {
    hit = await deps.store.request(email, hash);
  } catch (e) {
    deps.log?.("reset: request failed", { error: errName(e) });
    return;
  }
  if (!hit) return;
  const link = resetLink(deps.baseUrl, token);
  let sent = false;
  try {
    await deps.mail.send(passwordResetMail(hit.to, link));
    sent = true;
  } catch (e) {
    // The name only: a message could hold the address. AccountMailNotSetUp from a live sender lands here too.
    deps.log?.("reset: mail not sent", { error: errName(e) });
  }
  try {
    await deps.store.mailed(hit.resetId, sender, sent);
  } catch (e) {
    deps.log?.("reset: mail outcome not recorded", { error: errName(e) });
  }
}

export interface ResetUseDeps {
  store: ResetStore;
  /** Per client address. */
  limiter: RateLimiter;
  params?: ScryptParams;
  /** Defaults to the process's PASSWORD_HASHING (CR2-R35.1); tests pass their own. */
  hashLimiter?: HashLimiter;
  log?: (message: string, fields: Record<string, string>) => void;
}

export interface ResetUseRequest {
  form: { token?: unknown; password?: unknown };
  ip: string | null;
}

/** POST /api/auth/reset/use. Success signs this browser out and sends it to /signin with a notice. */
export async function handleResetUse(deps: ResetUseDeps, req: ResetUseRequest): Promise<AuthResponse> {
  const token = req.form.token;
  if (!isResetToken(token)) return requestFail("link");
  const page = `${RESET_PATH}${token}`;
  const fail = (c: UseErrorCode) => at(page, "error", c);
  if (!hasIp(req.ip)) {
    deps.log?.("reset: use without a client address refused", {});
    return fail("no_address");
  }
  if (!deps.limiter.hit(`ip:${ipKeyOf(req.ip)}`).allowed) return fail("rate_limited");
  let password: string;
  try {
    password = checkNewPassword(req.form.password);
  } catch (e) {
    if (e instanceof AuthRefusal && (e.code === "password_short" || e.code === "password_long")) return fail(e.code);
    throw e;
  }
  try {
    const hash = hashToken(token);
    // A dead link is answered by its page (which names why) before any password is hashed.
    if ((await deps.store.status(hash)).status !== "open") return { status: 303, location: page };
    // Busy hashing (CR2-R35.1) throws before the link is used, so the person can try the same link again.
    const r = await deps.store.use(hash, await hashPassword(password, deps.params ?? DEFAULT_PARAMS, deps.hashLimiter ?? PASSWORD_HASHING));
    if (r !== "done") return { status: 303, location: page };
    return { status: 303, location: `/signin?notice=${PASSWORD_RESET_NOTICE}`, setCookie: clearSessionCookie() };
  } catch (e) {
    if (e instanceof PasswordHashBusy) {
      deps.log?.("reset: password hashing busy", {});
      return busyAnswer(page, "reset", e);
    }
    deps.log?.("reset: use failed", { error: errName(e) });
    return fail("server");
  }
}

// ─── Issued links ───

export const MEMBERS_TAB = "/admin?tab=members";
/** Codes /admin Members maps to words (zone ZJ): done=reset_link; error=reset_self, not_found, bad_request, unavailable. */
export const MEMBER_RESET_DONE = "reset_link";
export type MemberResetError = "reset_self" | "not_found" | "bad_request" | "unavailable";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface IssueMemberDeps {
  store: Pick<ResetStore, "issueForMember">;
  newToken?: () => NewResetToken;
  log?: (message: string, fields: Record<string, string>) => void;
}

/**
 * POST /api/auth/reset/issue: an owner's "Make a reset link" for a member (CR2-R18.2). Answers the redirect location: the
 * Members tab with the token in the fragment, shown once by the copy island. A staff member is sent to /admin (the owner-only
 * refusal); the SQL checks the owner again from the session hash.
 */
export async function handleIssueMemberReset(
  deps: IssueMemberDeps,
  session: { role: Role; memberId: string },
  sessionHash: string,
  form: { memberId?: unknown },
): Promise<string> {
  if (session.role !== "owner") return "/admin";
  const fail = (c: MemberResetError) => `${MEMBERS_TAB}&error=${c}`;
  const id = typeof form.memberId === "string" ? form.memberId : "";
  if (!UUID.test(id)) return fail("bad_request");
  if (id.toLowerCase() === session.memberId.toLowerCase()) return fail("reset_self");
  try {
    const { token, hash } = (deps.newToken ?? newResetToken)();
    const r = await deps.store.issueForMember(sessionHash, id, hash);
    if (r === "issued") return `${MEMBERS_TAB}&done=${MEMBER_RESET_DONE}#${RESET_FRAGMENT_KEY}=${token}`;
    if (r === "not_owner") return "/admin";
    return fail(r === "self" ? "reset_self" : "not_found");
  } catch (e) {
    deps.log?.("reset: issue for member failed", { error: errName(e) });
    return fail("unavailable");
  }
}

/** Codes /ops Workspaces maps to words (zone ZJ). */
export type OwnerResetError = "bad_request" | "reset_email" | "reset_not_owner" | "reset_demo" | "no_workspace" | "not_operator";
export const OWNER_RESET_NOTICE = "reset_link";

/**
 * An Operator's "Make a reset link" for a workspace owner (CR2-R18.2), for zone ZJ's POST /api/ops/workspaces. The Operator
 * types the owner's email (the console shows no member data); the SQL checks it is an active owner of that workspace and
 * writes exactly one ops_audit row. ZJ puts the token in the answer's fragment (#reset=<token>) for its copy island.
 */
export async function issueOwnerResetLink(
  store: OpsResetStore,
  operatorId: string,
  form: { workspaceId?: unknown; email?: unknown },
  newToken: () => NewResetToken = newResetToken,
): Promise<{ ok: true; token: string } | { ok: false; code: OwnerResetError }> {
  const ws = typeof form.workspaceId === "string" ? form.workspaceId : "";
  if (!UUID.test(ws) || !UUID.test(operatorId)) return { ok: false, code: "bad_request" };
  let email: string;
  try {
    email = normaliseEmail(form.email);
  } catch (e) {
    if (e instanceof AuthRefusal) return { ok: false, code: "reset_email" };
    throw e;
  }
  const { token, hash } = newToken();
  const r = await store.issueForOwner(ws, email, hash, operatorId);
  if (r.ok) return { ok: true, token };
  const code: Record<OwnerIssueRefusal, OwnerResetError> = { not_operator: "not_operator", no_workspace: "no_workspace", demo_copy: "reset_demo", not_owner: "reset_not_owner" };
  return { ok: false, code: code[r.reason] };
}

// ─── The /reset/<token> page ───

export const LINK_CHECK_FAILED = "The link could not be checked right now. Nothing was changed. Try again in a moment.";

export interface ResetLinkView {
  state: ResetStatus | "error";
  /** Why the link does not work (or the check failed); null while it is open. */
  message: string | null;
  /** The account's email, for the read-only field and password managers; only while open. */
  email: string | null;
  /** The fixed words of an ?error= code; null for no or an unknown code. */
  error: string | null;
  /** The token for the form's hidden field; only while open. */
  token: string | null;
}

/** The page's state from the link lookup (null: the token is not even the right shape, so it was not looked up). */
export function resetLinkView(token: string, lookup: { status: ResetStatus; email: string | null } | null | "error", query: { error?: string | null }): ResetLinkView {
  if (lookup === "error") return { state: "error", message: LINK_CHECK_FAILED, email: null, error: null, token: null };
  if (!isResetToken(token) || lookup === null || lookup.status === "unknown") return { state: "unknown", message: LINK_STATES.unknown, email: null, error: null, token: null };
  if (lookup.status !== "open") return { state: lookup.status, message: LINK_STATES[lookup.status], email: null, error: null, token: null };
  return { state: "open", message: null, email: lookup.email, error: useErrorText(query.error ?? null), token };
}
