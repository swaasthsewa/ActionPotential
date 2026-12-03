// Sign-up and sign-in logic (AC-R1.1a, AC-R1.1b, AC-R33.7). Pure: storage sits behind AuthStore, time is injected.
// Email and password is the only way to sign in. There is no magic link and no one-time code. The one mail the App sends is a
// password reset link to the account's own address (CR-02 D1, src/platform/auth/reset.ts), and that link only sets a password.
import {
  hashPassword,
  needsRehash,
  PASSWORD_HASHING,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PasswordHashBusy,
  verifyPassword,
  type HashLimiter,
  type ScryptParams,
  DEFAULT_PARAMS,
} from "./password.ts";
import { hashSessionToken, newSession, type NewSession, type SessionInfo } from "./session.ts";

export const SIGNING_KEY_ID = "k1";
export const WORKSPACE_NAME_MAX = 80;
export const EMAIL_MAX = 254;

export interface NewAccount {
  email: string;
  passwordHash: string;
  workspaceName: string;
  signingKeyId: string;
}

export interface Credentials {
  userId: string;
  workspaceId: string;
  passwordHash: string;
}

/** Port. The Postgres adapter is src/platform/auth/pg-store.ts. */
export interface AuthStore {
  /** Creates the user, the Workspace and the owner Member in one transaction. Throws EmailTaken. Starts no session. */
  createAccount(a: NewAccount): Promise<{ userId: string; workspaceId: string; memberId: string }>;
  findCredentials(email: string): Promise<Credentials | null>;
  createSession(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  updatePasswordHash(userId: string, passwordHash: string): Promise<void>;
  resolveSession(tokenHash: string, now: Date): Promise<SessionInfo | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /** Removes every expired session; returns how many. Run from the Scheduler or a cron. */
  purgeExpiredSessions(): Promise<number>;
}

export class EmailTaken extends Error {
  constructor() {
    super("email already registered");
    this.name = "EmailTaken";
  }
}

export type RefusalCode = "email" | "password_short" | "password_long" | "workspace_name" | "credentials";

/** Text for every refusal: what is wrong and what to do. The pages look the message up by code, so no text travels in a URL. */
export const REFUSAL_MESSAGES: Readonly<Record<RefusalCode, string>> = {
  email: "Enter an email address like name@example.com.",
  password_short: `Use at least ${PASSWORD_MIN_LENGTH} characters. A longer phrase is safer.`,
  password_long: `Use at most ${PASSWORD_MAX_LENGTH} characters.`,
  workspace_name: `Use at most ${WORKSPACE_NAME_MAX} characters for the workspace name.`,
  // One message for every failed sign-in, so it does not say whether the email exists.
  credentials: "The email or password is not right. Check both and try again.",
};

export const SIGNIN_REFUSAL = REFUSAL_MESSAGES.credentials;

export class AuthRefusal extends Error {
  readonly code: RefusalCode;
  constructor(code: RefusalCode) {
    super(REFUSAL_MESSAGES[code]);
    this.name = "AuthRefusal";
    this.code = code;
  }
}

export interface AuthDeps {
  store: AuthStore;
  now: () => Date;
  /** Defaults to DEFAULT_PARAMS; tests pass cheap ones. */
  params?: ScryptParams;
  /** Defaults to the process's PASSWORD_HASHING (2 at a time, capped queue; CR2-R35.1); tests pass their own. */
  hashLimiter?: HashLimiter;
}

// Printable ASCII only. Postgres lower() in the CHECK on users.email follows the database locale for non-ASCII letters, so an
// address with such letters could pass here and fail there (SQLSTATE 23514). Internationalised addresses are not accepted.
const EMAIL_SHAPE = /^[\x21-\x7e]+@[\x21-\x7e]+\.[\x21-\x7e]+$/;

/** Lowercases A to Z only, which is what lower() does to ASCII in every locale. */
export const asciiLower = (s: string): string => s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));

export function normaliseEmail(raw: unknown): string {
  const email = typeof raw === "string" ? asciiLower(raw.trim()) : "";
  if (!email || email.length > EMAIL_MAX || email.split("@").length !== 2 || !EMAIL_SHAPE.test(email)) {
    throw new AuthRefusal("email");
  }
  return email;
}

/** The password rules for a new password: sign-up, an invite and a password reset (CR2-R18.3) all use these. */
export function checkNewPassword(raw: unknown): string {
  return checkPasswordForSignUp(raw);
}

function checkPasswordForSignUp(raw: unknown): string {
  if (typeof raw !== "string" || raw.length < PASSWORD_MIN_LENGTH) {
    throw new AuthRefusal("password_short");
  }
  if (raw.length > PASSWORD_MAX_LENGTH) {
    throw new AuthRefusal("password_long");
  }
  return raw;
}

export interface SignedIn {
  session: NewSession;
  userId: string;
  workspaceId: string;
}

/**
 * AC-R1.1a: creates the account and a Workspace with the person as Owner. It does not sign them in and returns nothing, so the
 * outcome is the same for a new and an already registered email (the App sends no email, so it cannot verify ownership).
 * The password is hashed in both cases, so the time taken is close too. Bad input is still refused, because that does not
 * depend on the email being registered.
 */
export async function signUp(deps: AuthDeps, input: { email: unknown; password: unknown; workspaceName?: unknown }): Promise<void> {
  const email = normaliseEmail(input.email);
  const password = checkPasswordForSignUp(input.password);
  const name = typeof input.workspaceName === "string" ? input.workspaceName.trim() : "";
  if (name.length > WORKSPACE_NAME_MAX) throw new AuthRefusal("workspace_name");
  // PasswordHashBusy goes up to the handler (a 503); no account is made.
  const passwordHash = await hashPassword(password, deps.params ?? DEFAULT_PARAMS, deps.hashLimiter ?? PASSWORD_HASHING);
  try {
    await deps.store.createAccount({ email, passwordHash, workspaceName: name || "My workspace", signingKeyId: SIGNING_KEY_ID });
  } catch (e) {
    if (!(e instanceof EmailTaken)) throw e;
  }
}

let dummyHash: Promise<string> | undefined;
/**
 * Verified against when the email is unknown, so an unknown email costs the same time as a wrong password. A failed attempt
 * (PasswordHashBusy) is not kept, so the next sign-in makes it again.
 */
function decoyHash(params: ScryptParams, limiter: HashLimiter): Promise<string> {
  if (!dummyHash) {
    const made = hashPassword("decoy password, never matches", params, limiter);
    dummyHash = made;
    made.catch(() => {
      if (dummyHash === made) dummyHash = undefined;
    });
  }
  return dummyHash;
}

/**
 * AC-R1.1b: email and password only. Every failure raises the same AuthRefusal("credentials"). When hashing is busy it raises
 * PasswordHashBusy instead (CR2-R35.1), whether or not the email has an account, and nothing is decided about the password.
 */
export async function signIn(deps: AuthDeps, input: { email: unknown; password: unknown }): Promise<SignedIn> {
  const params = deps.params ?? DEFAULT_PARAMS;
  const limiter = deps.hashLimiter ?? PASSWORD_HASHING;
  const refuse = (): never => {
    throw new AuthRefusal("credentials");
  };
  let email: string;
  try {
    email = normaliseEmail(input.email);
  } catch {
    return refuse();
  }
  const password = typeof input.password === "string" && input.password.length <= PASSWORD_MAX_LENGTH ? input.password : null;
  const found = await deps.store.findCredentials(email);
  const ok = await verifyPassword(password ?? "", found?.passwordHash ?? (await decoyHash(params, limiter)), limiter);
  if (!found || password === null || !ok) return refuse();
  if (needsRehash(found.passwordHash, params)) {
    let rehashed: string | null = null;
    try {
      rehashed = await hashPassword(password, params, limiter);
    } catch (e) {
      // Busy: the password was right, so sign in now and rehash on a later sign-in.
      if (!(e instanceof PasswordHashBusy)) throw e;
    }
    if (rehashed !== null) await deps.store.updatePasswordHash(found.userId, rehashed);
  }
  const session = newSession(deps.now());
  await deps.store.createSession(found.userId, session.tokenHash, session.expiresAt);
  return { session, userId: found.userId, workspaceId: found.workspaceId };
}

export async function signOut(deps: AuthDeps, token: string | null): Promise<void> {
  if (token) await deps.store.deleteSession(hashSessionToken(token));
}

/** Null when there is no token, the session is unknown or it has expired. */
export async function currentSession(deps: AuthDeps, token: string | null): Promise<SessionInfo | null> {
  if (!token) return null;
  return deps.store.resolveSession(hashSessionToken(token), deps.now());
}
