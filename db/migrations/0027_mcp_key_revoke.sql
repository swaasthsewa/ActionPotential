-- 0027: revoke the MCP_Key (original task 34, CR-01 task 52.3; AC-R14.4b, AC-R19.3, CR1-R51.2). Forward-only.
-- A revoked key keeps its public_tokens row with revoked_at set, so the MCP_Server can tell a revoked key from an unknown one
-- and give the reason. Only the key's SHA-256 hash is stored, as before; nothing else is added to the row.
--   * revoked_at: set once by the owner's revoke; only an mcp_key row may carry it. ap_app may update that column only.
--   * The one-key-per-workspace index now counts only keys that are not revoked, so the owner can create a new key after a
--     revoke while the revoked row stays listed.
--   * resolve_public_token skips revoked rows (for every kind), so a revoked key never resolves to its workspace.
--   * mcp_key_revoked(hash) answers only true or false: it returns no workspace id, so it reveals nothing about any tenant.
--   * An index on the audit rows by workspace and time, for the Audit log tab of /admin (CR-01 task 52.4).
-- No new table, so RLS, the demo purge and the append-only guards are unchanged.

SET ROLE ap_migrator;

ALTER TABLE public_tokens ADD COLUMN revoked_at timestamptz;
ALTER TABLE public_tokens ADD CONSTRAINT public_tokens_revoked_mcp_key_only CHECK (revoked_at IS NULL OR kind = 'mcp_key');
GRANT UPDATE (revoked_at) ON public_tokens TO ap_app;

DROP INDEX public_tokens_one_mcp_key;
CREATE UNIQUE INDEX public_tokens_one_active_mcp_key ON public_tokens (workspace_id) WHERE kind = 'mcp_key' AND revoked_at IS NULL;

-- Replaced in place, so its owner (ap_definer) and grants are kept (as claim_job in 0004).
CREATE OR REPLACE FUNCTION resolve_public_token(p_token_hash bytea, p_kind text)
RETURNS TABLE (workspace_id uuid, target_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT t.workspace_id, t.target_id
  FROM public.public_tokens t
  WHERE t.token_hash = p_token_hash
    AND t.kind = p_kind
    AND (t.expires_at IS NULL OR t.expires_at > now())
    AND t.revoked_at IS NULL
$$;

CREATE FUNCTION mcp_key_revoked(p_token_hash bytea)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.public_tokens t
    WHERE t.token_hash = p_token_hash AND t.kind = 'mcp_key' AND t.revoked_at IS NOT NULL
  )
$$;

GRANT CREATE ON SCHEMA public TO ap_definer;
ALTER FUNCTION mcp_key_revoked(bytea) OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;
REVOKE ALL ON FUNCTION mcp_key_revoked(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mcp_key_revoked(bytea) TO ap_app;

-- The Audit log tab of /admin (CR-01 task 52.4) reads one workspace's rows newest first, 50 a page.
CREATE INDEX audit_log_workspace_time_idx ON audit_log (workspace_id, created_at DESC, id DESC);

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0026) so the H3 append-only check sees the guard in this file: the index
-- above names the table. Its behaviour is unchanged.
CREATE OR REPLACE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

RESET ROLE;
