// Postgres store behind operator sign-in and the operator session (CR1-R53.1, CR1-R53.2, CR1-R53.5, CR1-P12). Built on the
// ops pool (OPS_DATABASE_URL, a login user in role ap_ops; src/ops/ops-db.ts), never on a workspace pool: ap_ops has grants
// on operators, ops_sessions and ops_audit only (migration 0034).
//
// What is audited. CR1-R53.5 asks for one ops_audit row per operator write. Opening a session (sign-in) and revoking it
// (sign-out) are the operator's own writes and each write one row in the same transaction. A refused sign-in writes
// nothing: it changes no row, and an unknown email has no operator id for the row (ops_audit.operator_id is NOT NULL).
// Refusals are logged with their reason code instead (src/ops/signin.ts). Moving last_seen_at forward on each request and
// closing an idle or expired session are bookkeeping by the App, not the operator's acts, so they are not audited.
import type { PgConnection } from "../platform/tenancy/pg-tx.ts";

export interface OpsOperator {
  id: string;
  email: string;
  passwordHash: string;
  /** The sealed TOTP secret (src/ops/secret-box.ts), opened with the operator's email as context. */
  totpSecretBox: string;
  /** The last accepted TOTP step (replay guard), null before the first sign-in. */
  totpLastStep: number | null;
  disabled: boolean;
}

export interface OpsSessionRecord {
  sessionId: string;
  operatorId: string;
  email: string;
  disabled: boolean;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
}

export interface OpenOpsSession {
  operatorId: string;
  /** SHA-256 of the cookie token, hex (hashOpsToken). */
  tokenHash: string;
  /** The TOTP step the code matched; stored as totp_last_step in the same transaction. */
  step: number;
  now: Date;
  expiresAt: Date;
}

/** `replayed`: the step was already used (or a parallel sign-in used it first), or the operator was disabled meanwhile. */
export type OpenOpsSessionResult = { ok: true; sessionId: string } | { ok: false; reason: "replayed" };

export interface OpsAuthStore {
  /** The operator with this (normalised) email, or null. */
  findOperator(email: string): Promise<OpsOperator | null>;
  /** In one transaction: moves totp_last_step forward (only forward), inserts the session and its `signed_in` audit row. */
  openSession(s: OpenOpsSession): Promise<OpenOpsSessionResult>;
  /** The open (not revoked) session with this token hash, or null. */
  resolveSession(tokenHash: string): Promise<OpsSessionRecord | null>;
  /** Moves last_seen_at forward to `now` (never back). */
  touchSession(sessionId: string, now: Date): Promise<void>;
  /** Revokes a session that went idle or passed its hard limit. Not audited (see the header). */
  closeSession(sessionId: string, now: Date): Promise<void>;
  /** Revokes the session with this token hash and writes its `signed_out` audit row. False when there was no open session. */
  signOut(tokenHash: string, now: Date): Promise<boolean>;
}

/** The parts of a pg.Pool this store uses: autocommitted reads, and one connection per transaction. */
export interface OpsPool {
  query(sql: string, params?: unknown[]): Promise<unknown>;
  connect(): Promise<PgConnection>;
}

type Row = Record<string, unknown>;
type Query = (sql: string, params?: unknown[]) => Promise<Row[]>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] } | undefined)?.rows ?? []) as Row[];

const HEX_HASH = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const checkHash = (h: string): string => {
  if (!HEX_HASH.test(h)) throw new TypeError("an operator session token hash is 64 hex characters");
  return h;
};
const checkId = (id: string): string => {
  if (!UUID.test(id)) throw new TypeError("an id must be a UUID");
  return id;
};
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));
/** bigint arrives as a string; a TOTP step is far below 2^53. */
const stepOf = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** BEGIN, fn, COMMIT on one connection; ROLLBACK and rethrow on any error. */
export async function inOpsTransaction<T>(pool: Pick<OpsPool, "connect">, fn: (q: Query) => Promise<T>): Promise<T> {
  const conn = await pool.connect();
  const q: Query = async (sql, params) => rowsOf(await conn.query(sql, params));
  let failure: unknown;
  try {
    await conn.query("BEGIN");
    const out = await fn(q);
    await conn.query("COMMIT");
    return out;
  } catch (e) {
    failure = e;
    await conn.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    conn.release(failure);
  }
}

const AUDIT_SQL =
  "INSERT INTO ops_audit (operator_id, action, target_kind, target_id, before, after, at) VALUES ($1::uuid, $2, 'ops_session', $3, NULL, $4::jsonb, $5::timestamptz)";

export function createOpsAuthStore(pool: OpsPool): OpsAuthStore {
  const q: Query = async (sql, params) => rowsOf(await pool.query(sql, params));
  return {
    async findOperator(email) {
      const r = (await q("SELECT id, email, password_hash, totp_secret_box, totp_last_step, disabled FROM operators WHERE email = $1", [email]))[0];
      if (!r) return null;
      return {
        id: String(r.id),
        email: String(r.email),
        passwordHash: String(r.password_hash),
        totpSecretBox: String(r.totp_secret_box),
        totpLastStep: stepOf(r.totp_last_step),
        disabled: r.disabled === true,
      };
    },

    openSession(s) {
      if (!Number.isSafeInteger(s.step) || s.step < 0) throw new RangeError("the TOTP step must be a non-negative integer");
      return inOpsTransaction(pool, async (tx) => {
        // Compare and set: two sign-ins with the same code cannot both move the step, so only one opens a session.
        const moved = await tx(
          "UPDATE operators SET totp_last_step = $2 WHERE id = $1::uuid AND NOT disabled AND (totp_last_step IS NULL OR totp_last_step < $2) RETURNING id",
          [checkId(s.operatorId), s.step],
        );
        if (moved.length === 0) return { ok: false, reason: "replayed" } as const;
        const at = s.now.toISOString();
        const id = (
          await tx(
            "INSERT INTO ops_sessions (token_hash, operator_id, created_at, last_seen_at, expires_at) VALUES (decode($1, 'hex'), $2::uuid, $3::timestamptz, $3::timestamptz, $4::timestamptz) RETURNING id",
            [checkHash(s.tokenHash), s.operatorId, at, s.expiresAt.toISOString()],
          )
        )[0]?.id;
        if (typeof id !== "string") throw new Error("the operator session was not stored");
        await tx(AUDIT_SQL, [s.operatorId, "signed_in", id, JSON.stringify({ expires_at: s.expiresAt.toISOString() }), at]);
        return { ok: true, sessionId: id } as const;
      });
    },

    async resolveSession(tokenHash) {
      const r = (
        await q(
          "SELECT s.id, s.operator_id, o.email, o.disabled, s.created_at, s.last_seen_at, s.expires_at FROM ops_sessions s " +
            "JOIN operators o ON o.id = s.operator_id WHERE s.token_hash = decode($1, 'hex') AND s.revoked_at IS NULL",
          [checkHash(tokenHash)],
        )
      )[0];
      if (!r) return null;
      return {
        sessionId: String(r.id),
        operatorId: String(r.operator_id),
        email: String(r.email),
        disabled: r.disabled === true,
        createdAt: date(r.created_at),
        lastSeenAt: date(r.last_seen_at),
        expiresAt: date(r.expires_at),
      };
    },

    async touchSession(sessionId, now) {
      await q("UPDATE ops_sessions SET last_seen_at = greatest(last_seen_at, $2::timestamptz) WHERE id = $1::uuid AND revoked_at IS NULL", [checkId(sessionId), now.toISOString()]);
    },

    async closeSession(sessionId, now) {
      // greatest(): revoked_at may not precede created_at (table check), even with a clock that stepped back.
      await q("UPDATE ops_sessions SET revoked_at = greatest(created_at, $2::timestamptz) WHERE id = $1::uuid AND revoked_at IS NULL", [checkId(sessionId), now.toISOString()]);
    },

    signOut(tokenHash, now) {
      return inOpsTransaction(pool, async (tx) => {
        const r = (
          await tx(
            "UPDATE ops_sessions SET revoked_at = greatest(created_at, $2::timestamptz) WHERE token_hash = decode($1, 'hex') AND revoked_at IS NULL RETURNING id, operator_id, revoked_at",
            [checkHash(tokenHash), now.toISOString()],
          )
        )[0];
        if (!r) return false;
        const revokedAt = date(r.revoked_at).toISOString();
        await tx(AUDIT_SQL, [String(r.operator_id), "signed_out", String(r.id), JSON.stringify({ revoked_at: revokedAt }), now.toISOString()]);
        return true;
      });
    },
  };
}
