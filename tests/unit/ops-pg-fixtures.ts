// Shared Postgres helpers for the operator console tests (ops-platform-pg, ops-functions-pg; CR1-R53, CR1-R54, CR1-P9, CR1-P12).
// Synthetic data only: example.com addresses.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hasCode, type Conn, type Pool } from "./pg-helpers.ts";

export type Q = Conn["query"];
export type Fails = (sql: string, params: unknown[], code: string) => Promise<void>;

/** One rolled-back transaction as the test's (superuser) connection; `fails` checks a statement fails with a SQLSTATE. */
export async function rolledBack(pool: Pool, fn: (q: Q, fails: Fails) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  const q: Q = c.query.bind(c);
  try {
    await q("BEGIN");
    await fn(q, async (sql, params, code) => {
      await q("SAVEPOINT expect_fail");
      await assert.rejects(q(sql, params), hasCode(code), sql);
      await q("ROLLBACK TO SAVEPOINT expect_fail");
    });
  } finally {
    await q("ROLLBACK").catch(() => undefined);
    c.release();
  }
}

export const BOX = "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBA.CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";
export const HASH = "scrypt$65536$8$2$c2FsdHNhbHRzYWx0c2FsdA==$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g=";

/** Adds an operator as ap_ops, the operator role, and returns its id. */
export async function addOperator(q: Q, opts: { disabled?: boolean } = {}): Promise<string> {
  await q("SET LOCAL ROLE ap_ops");
  const email = `ops-${randomUUID().slice(0, 8)}@example.com`;
  const id = (await q("INSERT INTO operators (email, password_hash, totp_secret_box, disabled) VALUES ($1, $2, $3, $4) RETURNING id", [email, HASH, BOX, opts.disabled === true])).rows[0]?.id;
  await q("RESET ROLE");
  return String(id);
}
