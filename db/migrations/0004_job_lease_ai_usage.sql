-- 0004: job lease and last_error, daily AI token usage (review items: stuck running jobs, lost failure reasons, budget store).
-- Forward-only. claim_job() is replaced in place, so its owner (ap_definer) and grants are kept.

SET ROLE ap_migrator;

ALTER TABLE jobs ADD COLUMN locked_until timestamptz;
ALTER TABLE jobs ADD COLUMN last_error text;

-- One row per workspace per UTC day. reserve() in the gateway updates it with a conditional upsert.
CREATE TABLE ai_usage (
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  day date NOT NULL,
  tokens bigint NOT NULL DEFAULT 0 CHECK (tokens >= 0),
  PRIMARY KEY (workspace_id, day)
);

ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_usage_workspace_isolation ON ai_usage
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON ai_usage TO ap_app;

-- Claims one due job, or a running job whose lease expired (the worker died or its bookkeeping failed).
-- The lease is five minutes; handlers carry an idempotency_key so a re-run is safe.
CREATE OR REPLACE FUNCTION claim_job()
RETURNS TABLE (id uuid, workspace_id uuid, queue text, payload jsonb, idempotency_key text, attempts integer)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.jobs j
  SET status = 'running', attempts = j.attempts + 1, locked_until = now() + interval '5 minutes'
  WHERE j.id = (
    SELECT c.id FROM public.jobs c
    WHERE (c.status = 'queued' AND c.run_after <= now())
       OR (c.status = 'running' AND coalesce(c.locked_until, '-infinity'::timestamptz) < now())
    ORDER BY c.run_after, c.id
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  RETURNING j.id, j.workspace_id, j.queue, j.payload, j.idempotency_key, j.attempts
$$;

RESET ROLE;
