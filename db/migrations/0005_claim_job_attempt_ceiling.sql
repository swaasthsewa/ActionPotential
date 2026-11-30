-- 0005: claim_job() enforces the attempt ceiling (review: a job whose worker keeps crashing was re-claimed without limit).
-- Forward-only. The signature changes, so the 0004 function is dropped and recreated with owner and grants restored.

SET ROLE ap_migrator;

DROP FUNCTION claim_job();

-- First marks expired `running` rows that already used p_max_attempts as failed, then claims one due job, or an expired
-- `running` job below the ceiling. The lease is five minutes and is not renewed: handlers must finish inside it.
CREATE FUNCTION claim_job(p_max_attempts integer DEFAULT 5)
RETURNS TABLE (id uuid, workspace_id uuid, queue text, payload jsonb, idempotency_key text, attempts integer)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH exhausted AS (
    UPDATE public.jobs x
    SET status = 'failed', last_error = 'worker lease expired after ' || x.attempts || ' attempts'
    WHERE x.status = 'running' AND x.locked_until < now() AND x.attempts >= p_max_attempts
    RETURNING x.id
  )
  UPDATE public.jobs j
  SET status = 'running', attempts = j.attempts + 1, locked_until = now() + interval '5 minutes'
  WHERE j.id = (
    SELECT c.id FROM public.jobs c
    WHERE (c.status = 'queued' AND c.run_after <= now())
       OR (c.status = 'running' AND coalesce(c.locked_until, '-infinity'::timestamptz) < now() AND c.attempts < p_max_attempts)
    ORDER BY c.run_after, c.id
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  RETURNING j.id, j.workspace_id, j.queue, j.payload, j.idempotency_key, j.attempts
$$;

GRANT CREATE ON SCHEMA public TO ap_definer;
ALTER FUNCTION claim_job(integer) OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;
REVOKE ALL ON FUNCTION claim_job(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_job(integer) TO ap_app;

RESET ROLE;
