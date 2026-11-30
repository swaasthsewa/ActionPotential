-- 0002: SECURITY DEFINER functions and public tokens (task 8.2; AC-R25.4, AC-R25.5, AC-R25.6).
-- resolve_public_token and claim_job are the only code that reads across the tenant boundary.
-- Only the SHA-256 hash of a token is stored. Owned by ap_definer (BYPASSRLS), executable by ap_app.

SET ROLE ap_migrator;

CREATE TABLE public_tokens (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  token_hash bytea NOT NULL CHECK (octet_length(token_hash) = 32),
  kind text NOT NULL CHECK (kind IN ('visitor_form', 'receipt', 'withdrawal', 'guardian', 'invite')),
  target_id uuid NOT NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (token_hash, kind)
);

ALTER TABLE public_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY public_tokens_workspace_isolation ON public_tokens
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

GRANT SELECT, INSERT, DELETE ON public_tokens TO ap_app;
GRANT SELECT ON public_tokens TO ap_definer;
GRANT SELECT, UPDATE ON jobs TO ap_definer;

CREATE FUNCTION resolve_public_token(p_token_hash bytea, p_kind text)
RETURNS TABLE (workspace_id uuid, target_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT t.workspace_id, t.target_id
  FROM public.public_tokens t
  WHERE t.token_hash = p_token_hash
    AND t.kind = p_kind
    AND (t.expires_at IS NULL OR t.expires_at > now())
$$;

-- Claims one due job and returns it. The caller then sets app.workspace_id from the returned workspace_id.
CREATE FUNCTION claim_job()
RETURNS TABLE (id uuid, workspace_id uuid, queue text, payload jsonb, idempotency_key text, attempts integer)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.jobs j
  SET status = 'running', attempts = j.attempts + 1
  WHERE j.id = (
    SELECT c.id FROM public.jobs c
    WHERE c.status = 'queued' AND c.run_after <= now()
    ORDER BY c.run_after, c.id
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  RETURNING j.id, j.workspace_id, j.queue, j.payload, j.idempotency_key, j.attempts
$$;

-- The new owner needs CREATE on the schema for the duration of the ownership change.
GRANT CREATE ON SCHEMA public TO ap_definer;
ALTER FUNCTION resolve_public_token(bytea, text) OWNER TO ap_definer;
ALTER FUNCTION claim_job() OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;
REVOKE ALL ON FUNCTION resolve_public_token(bytea, text), claim_job() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_public_token(bytea, text), claim_job() TO ap_app;

RESET ROLE;
