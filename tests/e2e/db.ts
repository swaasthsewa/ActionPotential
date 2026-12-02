// Read-only database checks for the browser specs (tasks 11.3, 28.2). Uses ADMIN_DATABASE_URL, which the e2e job sets (a
// throwaway service container), inside a READ ONLY transaction, so a spec can look at rows but never change them.
import { createHash } from "node:crypto";
import pg from "pg";

/**
 * Test seed for the Review_Queue spec only: writes the rows the pipeline writes when the model marks a fact low confidence
 * (the Simulator never does). Runs in one transaction on the given import's own workspace and source items.
 */
export async function seedLowConfidenceFacts(importId: string, facts: { kind: string; value: string; quote: string }[]): Promise<number> {
  const url = process.env.ADMIN_DATABASE_URL;
  if (!url) throw new Error("ADMIN_DATABASE_URL is not set; the e2e job sets it");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN");
    let n = 0;
    for (const f of facts) {
      const src = await client.query(
        "SELECT workspace_id, replace(id::text, '-', '') AS ref FROM source_items WHERE import_id = $1::uuid AND strpos(text, $2) > 0 ORDER BY id LIMIT 1",
        [importId, f.quote],
      );
      const s = src.rows[0] as { workspace_id: string; ref: string } | undefined;
      if (!s) throw new Error(`no source item of ${importId} holds "${f.quote}"`);
      const fact = await client.query(
        "INSERT INTO facts (workspace_id, import_ref, kind, value, quote, source_ref, confidence_label) VALUES ($1::uuid, $2, $3, to_jsonb($4::text), $5, $6, 'low') RETURNING id",
        [s.workspace_id, importId, f.kind, f.value, f.quote, s.ref],
      );
      await client.query(
        "INSERT INTO review_items (workspace_id, import_ref, reason, detail, source_ref, fact_id) VALUES ($1::uuid, $2, 'low_confidence', $3, $4, $5::uuid)",
        [s.workspace_id, importId, "Low confidence: check this fact against the quote before it is used.", s.ref, (fact.rows[0] as { id: string }).id],
      );
      n++;
    }
    await client.query("COMMIT");
    return n;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    await client.end();
  }
}

export async function readOnly(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const url = process.env.ADMIN_DATABASE_URL;
  if (!url) throw new Error("ADMIN_DATABASE_URL is not set; the e2e job sets it");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    const r = await client.query(sql, params);
    await client.query("ROLLBACK");
    return r.rows as Record<string, unknown>[];
  } finally {
    await client.end();
  }
}

/**
 * Test seed for the minors spec only (CR-01 task 44.1, AC-R38.9): moves the Guardian_Request behind a guardian link 15 days
 * into the past, so its 14 days have run out. Both times move together (expires_at = created_at + 14 days, migration 0032).
 * Finds the request by the link token's SHA-256 hash, as resolve_public_token does. Returns the request id.
 */
export async function expireGuardianRequest(token: string): Promise<string> {
  const url = process.env.ADMIN_DATABASE_URL;
  if (!url) throw new Error("ADMIN_DATABASE_URL is not set; the e2e job sets it");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const r = await client.query(
      "UPDATE guardian_requests g SET created_at = g.created_at - interval '15 days', expires_at = g.expires_at - interval '15 days' " +
        "FROM public_tokens t WHERE t.kind = 'guardian' AND t.token_hash = $1 AND g.id = t.target_id AND g.workspace_id = t.workspace_id AND g.status = 'pending' RETURNING g.id",
      [createHash("sha256").update(token, "utf8").digest()],
    );
    const id = (r.rows[0] as { id?: string } | undefined)?.id;
    if (!id) throw new Error("no pending guardian request has this link");
    return id;
  } finally {
    await client.end();
  }
}
