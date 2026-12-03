// `npm run ops:add-operator` (CR1-R53.3): the only way to create an operator. The logic is here, with the database, the
// hash, the secret and the password reader passed in, so it is unit tested; scripts/ops-add-operator.ts is the command.
//
// Usage: npm run ops:add-operator -- <email> [<database-url>] [--reset-password] [--reset-totp]
//   * The database URL defaults to OPS_DATABASE_URL; an admin URL may be given as an argument, as db:migrate takes its
//     URL. Either way the writes run as role ap_ops (SET LOCAL ROLE), with the operator role's grants only.
//   * The email must be on OPS_ALLOWED_EMAILS. The password is read from the terminal without echo, or from the first
//     line of standard input, never from the command line, so it does not land in the shell history.
//   * A new operator gets a fresh TOTP secret, stored sealed (src/ops/secret-box.ts, with the email as context). The
//     otpauth URI and the base32 secret are printed once and never stored in the clear.
//   * An existing email is refused unless --reset-password or --reset-totp (or both) is given. A reset sets the new
//     password or a new secret (and clears the replay step) and revokes the operator's open sessions. A reset of an email
//     that is not an operator yet is refused, so a typo does not quietly add someone.
//   * Each run that writes writes one ops_audit row: `operator_added` or `operator_reset`, by the operator concerned, with
//     no secret, hash or email in before or after (CR1-R53.5).
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "../platform/auth/password.ts";
import { emailAllowed, normaliseOpsEmail } from "./session-rules.ts";
import { sealSecret } from "./secret-box.ts";
import { otpauthUri } from "./totp.ts";

/** The issuer shown in the authenticator app next to the operator's email. */
export const OPS_TOTP_ISSUER = "ActionPotential ops";

export const ADD_OPERATOR_USAGE = "usage: npm run ops:add-operator -- <email> [<database-url>] [--reset-password] [--reset-totp]";

export interface AddOperatorArgs {
  email: string;
  /** Null: use OPS_DATABASE_URL. */
  databaseUrl: string | null;
  resetPassword: boolean;
  resetTotp: boolean;
}

export type ParsedArgs = { ok: true; args: AddOperatorArgs } | { ok: false; message: string };

const URL_ARG = /^postgres(ql)?:\/\//i;

/** Parses the command line. A password-like flag is refused with the reason, since a password must not be an argument. */
export function parseAddOperatorArgs(argv: readonly string[]): ParsedArgs {
  let email: string | null = null;
  let databaseUrl: string | null = null;
  let resetPassword = false;
  let resetTotp = false;
  for (const a of argv) {
    if (a === "--") continue;
    if (a === "--reset-password") resetPassword = true;
    else if (a === "--reset-totp") resetTotp = true;
    else if (/^--?p(assword)?(=|$)/i.test(a)) return { ok: false, message: "The password is never taken from the command line, so it stays out of the shell history. Leave it out and type it when asked." };
    else if (a.startsWith("-")) return { ok: false, message: `Unknown option ${a.split("=")[0]}. ${ADD_OPERATOR_USAGE}` };
    else if (URL_ARG.test(a)) {
      if (databaseUrl !== null) return { ok: false, message: `Give one database URL at most. ${ADD_OPERATOR_USAGE}` };
      databaseUrl = a;
    } else {
      if (email !== null) return { ok: false, message: `Give one email. ${ADD_OPERATOR_USAGE}` };
      email = a;
    }
  }
  if (email === null) return { ok: false, message: `Give the operator's email. ${ADD_OPERATOR_USAGE}` };
  return { ok: true, args: { email, databaseUrl, resetPassword, resetTotp } };
}

export type AddOperatorRefusalCode = "email" | "not_listed" | "exists" | "missing" | "password_short" | "password_long";

const REFUSALS: Readonly<Record<AddOperatorRefusalCode, string>> = {
  email: "This is not an email address. Give the operator's email, like ops@example.com.",
  not_listed: "This email is not on OPS_ALLOWED_EMAILS. Add it there first, then run this again.",
  exists: "An operator with this email exists. To change it, run again with --reset-password, --reset-totp or both.",
  missing: "No operator has this email, so there is nothing to reset. Run again without the reset options to add one.",
  password_short: `The password is too short. Use at least ${PASSWORD_MIN_LENGTH} characters; a longer phrase is safer.`,
  password_long: `The password is too long. Use at most ${PASSWORD_MAX_LENGTH} characters.`,
};

export class AddOperatorRefusal extends Error {
  readonly code: AddOperatorRefusalCode;
  constructor(code: AddOperatorRefusalCode) {
    super(REFUSALS[code]);
    this.name = "AddOperatorRefusal";
    this.code = code;
  }
}

type Row = Record<string, unknown>;
export type AddOperatorQuery = (sql: string, params?: unknown[]) => Promise<Row[]>;

export interface AddOperatorDeps {
  allowedEmails: readonly string[];
  /** secretBoxKey(OPS_TOTP_KEY). */
  totpKey: Buffer;
  /** hashPassword from src/platform/auth/password.ts (tests pass cheap parameters). */
  hash: (password: string) => Promise<string>;
  /** generateSecret from src/ops/totp.ts. */
  newSecret: () => string;
  /** Runs fn in one transaction on one connection. */
  transaction: <T>(fn: (q: AddOperatorQuery) => Promise<T>) => Promise<T>;
}

export interface AddOperatorInput {
  email: string;
  resetPassword: boolean;
  resetTotp: boolean;
  /** Asked only when a password is needed (a new operator or --reset-password), after the existence check. */
  readPassword: () => Promise<string>;
}

export interface AddOperatorResult {
  kind: "added" | "reset";
  operatorId: string;
  email: string;
  /** Set when a new secret was made: print once, never store. */
  setup: { uri: string; secret: string } | null;
  /** Open sessions revoked by a reset. */
  sessionsRevoked: number;
}

function checkPassword(raw: string): string {
  if (raw.length < PASSWORD_MIN_LENGTH) throw new AddOperatorRefusal("password_short");
  if (raw.length > PASSWORD_MAX_LENGTH) throw new AddOperatorRefusal("password_long");
  return raw;
}

const findId = async (q: AddOperatorQuery, email: string, lock: boolean): Promise<string | null> => {
  const r = (await q(`SELECT id FROM operators WHERE email = $1${lock ? " FOR UPDATE" : ""}`, [email]))[0];
  return r ? String(r.id) : null;
};

export async function addOperator(deps: AddOperatorDeps, input: AddOperatorInput): Promise<AddOperatorResult> {
  const email = normaliseOpsEmail(input.email);
  if (email === null) throw new AddOperatorRefusal("email");
  if (!emailAllowed(email, deps.allowedEmails)) throw new AddOperatorRefusal("not_listed");
  const reset = input.resetPassword || input.resetTotp;
  // A short read first, so the person is not asked for a password that would then be refused.
  const existing = await deps.transaction(async (q) => {
    await q("SET LOCAL ROLE ap_ops");
    return findId(q, email, false);
  });
  if (existing !== null && !reset) throw new AddOperatorRefusal("exists");
  if (existing === null && reset) throw new AddOperatorRefusal("missing");

  const passwordHash = existing === null || input.resetPassword ? await deps.hash(checkPassword(await input.readPassword())) : null;
  const secret = existing === null || input.resetTotp ? deps.newSecret() : null;
  const box = secret === null ? null : sealSecret(deps.totpKey, secret, email);
  const setup = secret === null ? null : { uri: otpauthUri(OPS_TOTP_ISSUER, email, secret), secret };

  return deps.transaction(async (q) => {
    await q("SET LOCAL ROLE ap_ops");
    // Checked again under a row lock: another run may have added or changed the operator while the password was typed.
    const id = await findId(q, email, true);
    if (existing === null) {
      if (id !== null) throw new AddOperatorRefusal("exists");
      const added = (await q("INSERT INTO operators (email, password_hash, totp_secret_box) VALUES ($1, $2, $3) RETURNING id", [email, passwordHash, box]))[0]?.id;
      if (typeof added !== "string") throw new Error("the operator was not stored");
      await q(
        "INSERT INTO ops_audit (operator_id, action, target_kind, target_id, before, after) VALUES ($1::uuid, 'operator_added', 'operator', $2, NULL, $3::jsonb)",
        [added, added, JSON.stringify({ password: "set", totp: "set" })],
      );
      return { kind: "added", operatorId: added, email, setup, sessionsRevoked: 0 };
    }
    if (id !== existing) throw new AddOperatorRefusal(id === null ? "missing" : "exists");
    if (passwordHash !== null) await q("UPDATE operators SET password_hash = $2 WHERE id = $1::uuid", [id, passwordHash]);
    if (box !== null) await q("UPDATE operators SET totp_secret_box = $2, totp_last_step = NULL WHERE id = $1::uuid", [id, box]);
    const revoked = (await q("UPDATE ops_sessions SET revoked_at = greatest(created_at, now()) WHERE operator_id = $1::uuid AND revoked_at IS NULL RETURNING id", [id])).length;
    await q(
      "INSERT INTO ops_audit (operator_id, action, target_kind, target_id, before, after) VALUES ($1::uuid, 'operator_reset', 'operator', $2, NULL, $3::jsonb)",
      [id, id, JSON.stringify({ password: passwordHash !== null ? "reset" : "unchanged", totp: box !== null ? "reset" : "unchanged", sessions_revoked: revoked })],
    );
    return { kind: "reset", operatorId: id, email, setup, sessionsRevoked: revoked };
  });
}

/** What the command prints after a successful run. The set-up lines appear only here, once. */
export function addOperatorReport(r: AddOperatorResult): string[] {
  const lines = [r.kind === "added" ? `Operator added: ${r.email}` : `Operator reset: ${r.email} (${r.sessionsRevoked} open session${r.sessionsRevoked === 1 ? "" : "s"} closed)`];
  if (r.setup) {
    lines.push(
      "Add this account to an authenticator app now. The set-up URI and the secret are shown only this once and are not stored in the clear.",
      `Set-up URI: ${r.setup.uri}`,
      `Secret for typing in by hand: ${r.setup.secret.replace(/(.{4})(?=.)/g, "$1 ")}`,
    );
  }
  return lines;
}

/**
 * The password from piped standard input: the first line, without its line ending. Empty input gives "", which the length
 * check then refuses.
 */
export function firstLine(text: string): string {
  const i = text.search(/\r?\n/);
  return i < 0 ? text : text.slice(0, i);
}

export type KeyState = { done: false; value: string } | { done: true; value: string } | { done: true; cancelled: true };

/**
 * One step of reading a password from a raw-mode terminal without echo: Enter ends it, Backspace removes the last
 * character, Ctrl-C and Ctrl-D (on an empty line) cancel, other control characters are ignored.
 */
export function passwordKeys(value: string, chunk: string): KeyState {
  let v = value;
  for (const ch of chunk) {
    if (ch === "\r" || ch === "\n") return { done: true, value: v };
    if (ch === "\u0003" || (ch === "\u0004" && v === "")) return { done: true, cancelled: true };
    if (ch === "\u007f" || ch === "\b") v = Array.from(v).slice(0, -1).join("");
    else if (ch >= " ") v += ch;
  }
  return { done: false, value: v };
}
