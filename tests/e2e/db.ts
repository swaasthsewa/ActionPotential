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

/**
 * Test seed for the booth handshake spec only (CR-02 W2-F4, CR2-R23.2): what Expo Mode does after a not-asked capture (zone
 * ZE calls issueHandshakeToken): a not-asked capture at the event behind `formToken` (the Booth_QR token), with a person when
 * `person` is given, and a handshake token for it, stored as its SHA-256 hash only. `ageMinutes` back-dates the token, so 31
 * gives an expired one (expires_at = created_at + 30 minutes, migration 0041). Returns the token, the capture and the person.
 */
export async function seedHandshakeCapture(
  formToken: string,
  opts: { person?: { name: string; email: string }; ageMinutes?: number } = {},
): Promise<{ token: string; captureId: string; personId: string | null }> {
  const url = process.env.ADMIN_DATABASE_URL;
  if (!url) throw new Error("ADMIN_DATABASE_URL is not set; the e2e job sets it");
  const { randomBytes, randomUUID } = await import("node:crypto");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN");
    const ev = await client.query("SELECT workspace_id, target_id FROM public_tokens WHERE kind = 'visitor_form' AND token_hash = $1", [createHash("sha256").update(formToken, "utf8").digest()]);
    const e = ev.rows[0] as { workspace_id: string; target_id: string } | undefined;
    if (!e) throw new Error("no booth form has this token");
    let personId: string | null = null;
    if (opts.person) {
      personId = randomUUID();
      await client.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3)", [personId, e.workspace_id, opts.person.name]);
      await client.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [e.workspace_id, personId, opts.person.email]);
    }
    const captureId = randomUUID();
    await client.query(
      "INSERT INTO captures (id, workspace_id, event_id, client_capture_id, captured_at, tag, agreement, person_id, status) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, now(), 'warm', 'not_asked', $5::uuid, 'done')",
      [captureId, e.workspace_id, e.target_id, `e2e-hs-${captureId}`, personId],
    );
    const token = randomBytes(32).toString("base64url");
    const age = Math.max(0, Math.floor(opts.ageMinutes ?? 0));
    await client.query(
      "INSERT INTO capture_handshake_tokens (workspace_id, capture_id, token_hash, created_at, expires_at) VALUES ($1::uuid, $2::uuid, $3, now() - make_interval(mins => $4), now() - make_interval(mins => $4) + interval '30 minutes')",
      [e.workspace_id, captureId, createHash("sha256").update(token, "utf8").digest(), age],
    );
    await client.query("COMMIT");
    return { token, captureId, personId };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}
