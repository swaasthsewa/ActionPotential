// Sign-up and sign-in logic (AC-R1.1a, AC-R1.1b, AC-R33.7). Pure: storage sits behind AuthStore, time is injected.
// Email and password is the only method. There is no magic link, no one-time code and no reset-by-email, because the App sends no email.
import { hashPassword, needsRehash, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, verifyPassword, type ScryptParams, DEFAULT_PARAMS } from "./password.ts";
import { hashSessionToken, newSession, type NewSession, type SessionInfo } from "./session.ts";

export const SIGNING_KEY_ID = "k1";
export const WORKSPACE_NAME_MAX = 80;
export const EMAIL_MAX = 254;

export interface NewAccount {
  email: string;
  passwordHash: string;
  workspaceName: string;
  signingKeyId: string;
  sessionHash: string;
  sessionExpiresAt: Date;
}

export interface Credentials {
  userId: string;
  workspaceId: string;
  passwordHash: string;
}

/** Port. The Postgres adapter is src/platform/auth/pg-store.ts. */
export interface AuthStore {
  /** Creates the user, the Workspace, the owner Member and the first session in one transaction. Throws EmailTaken. */
  createAccount(a: NewAccount): Promise<{ userId: string; workspaceId: string; memberId: string }>;
  findCredentials(email: string): Promise<Credentials | null>;
  createSession(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  updatePasswordHash(userId: string, passwordHash: string): Promise<void>;
  resolveSession(tokenHash: string, now: Date): Promise<SessionInfo | null>;
  deleteSession(tokenHash: string): Promise<void>;
}

export class EmailTaken extends Error {
  constructor() {
    super("email already registered");
    this.name = "EmailTaken";
  }
}

export type RefusalCode = "email" | "email_taken" | "password_short" | "password_long" | "workspace_name" | "credentials";

/** Text for every refusal: what is wrong and what to do. The pages look the message up by code, so no text travels in a URL. */
export const REFUSAL_MESSAGES: Readonly<Record<RefusalCode, string>> = {
  email: "Enter an email address like name@example.com.",
  email_taken: "An account with this email already exists. Sign in instead.",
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
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normaliseEmail(raw: unknown): string {
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!email || email.length > EMAIL_MAX || !EMAIL_SHAPE.test(email)) {
    throw new AuthRefusal("email");
  }
  return email;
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

/** AC-R1.1a: creates the account and a Workspace with the person as Owner, and signs them in. */
export async function signUp(deps: AuthDeps, input: { email: unknown; password: unknown; workspaceName?: unknown }): Promise<SignedIn & { memberId: string }> {
  const email = normaliseEmail(input.email);
  const password = checkPasswordForSignUp(input.password);
  const name = typeof input.workspaceName === "string" ? input.workspaceName.trim() : "";
  if (name.length > WORKSPACE_NAME_MAX) throw new AuthRefusal("workspace_name");
  const passwordHash = await hashPassword(password, deps.params ?? DEFAULT_PARAMS);
  const session = newSession(deps.now());
  try {
    const made = await deps.store.createAccount({
      email,
      passwordHash,
      workspaceName: name || "My workspace",
      signingKeyId: SIGNING_KEY_ID,
      sessionHash: session.tokenHash,
      sessionExpiresAt: session.expiresAt,
    });
    return { session, ...made };
  } catch (e) {
    if (e instanceof EmailTaken) throw new AuthRefusal("email_taken");
    throw e;
  }
}

let dummyHash: Promise<string> | undefined;
/** Verified against when the email is unknown, so an unknown email costs the same time as a wrong password. */
function decoyHash(params: ScryptParams): Promise<string> {
  dummyHash ??= hashPassword("decoy password, never matches", params);
  return dummyHash;
}

/** AC-R1.1b: email and password only. Every failure raises the same AuthRefusal("credentials"). */
export async function signIn(deps: AuthDeps, input: { email: unknown; password: unknown }): Promise<SignedIn> {
  const params = deps.params ?? DEFAULT_PARAMS;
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
  const ok = await verifyPassword(password ?? "", found?.passwordHash ?? (await decoyHash(params)));
  if (!found || password === null || !ok) return refuse();
  if (needsRehash(found.passwordHash, params)) {
    await deps.store.updatePasswordHash(found.userId, await hashPassword(password, params));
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
