-- 0006: lease token and renewal (review: a worker whose lease expired could overwrite the new owner's outcome, and the lease
-- length was fixed). Forward-only. claim_job() returns a new column, so the 0005 function is dropped and recreated with owner
-- and grants restored.

SET ROLE ap_migrator;

ALTER TABLE jobs ADD COLUMN lease_token uuid;

DROP FUNCTION claim_job(integer);

-- Same selection as 0005. Each claim stamps a fresh lease_token; the caller must present it to settle or renew the job.
CREATE FUNCTION claim_job(p_max_attempts integer DEFAULT 5, p_lease_seconds integer DEFAULT 300)
RETURNS TABLE (id uuid, workspace_id uuid, queue text, payload jsonb, idempotency_key text, attempts integer, lease_token uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH exhausted AS (
    UPDATE public.jobs x
    SET status = 'failed', last_error = 'worker lease expired after ' || x.attempts || ' attempts'
    WHERE x.status = 'running' AND x.locked_until < now() AND x.attempts >= p_max_attempts
    RETURNING x.id
  )
  UPDATE public.jobs j
  SET status = 'running', attempts = j.attempts + 1, lease_token = gen_random_uuid(),
      locked_until = now() + make_interval(secs => greatest(p_lease_seconds, 1))
  WHERE j.id = (
    SELECT c.id FROM public.jobs c
    WHERE (c.status = 'queued' AND c.run_after <= now())
       OR (c.status = 'running' AND coalesce(c.locked_until, '-infinity'::timestamptz) < now() AND c.attempts < p_max_attempts)
    ORDER BY c.run_after, c.id
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  RETURNING j.id, j.workspace_id, j.queue, j.payload, j.idempotency_key, j.attempts, j.lease_token
$$;

-- Extends the lease of a running job from now. Returns false when the token no longer matches (lease lost) or the job is not running.
CREATE FUNCTION renew_job_lease(p_job_id uuid, p_lease_token uuid, p_seconds integer)
RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH renewed AS (
    UPDATE public.jobs j
    SET locked_until = now() + make_interval(secs => greatest(p_seconds, 1))
    WHERE j.id = p_job_id AND j.lease_token = p_lease_token AND j.status = 'running'
    RETURNING j.id
  )
  SELECT EXISTS (SELECT 1 FROM renewed)
$$;

GRANT CREATE ON SCHEMA public TO ap_definer;
ALTER FUNCTION claim_job(integer, integer) OWNER TO ap_definer;
ALTER FUNCTION renew_job_lease(uuid, uuid, integer) OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;
REVOKE ALL ON FUNCTION claim_job(integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION renew_job_lease(uuid, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_job(integer, integer) TO ap_app;
GRANT EXECUTE ON FUNCTION renew_job_lease(uuid, uuid, integer) TO ap_app;

RESET ROLE;
