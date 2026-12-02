-- 0035: the operator console's definer functions (CR-01 task 58.1; CR1-R53.5, CR1-R53.6, CR1-R54.2 to CR1-R54.4,
-- CR1-R54.6, CR1-P9, CR1-P12; Addendum 16.3). Forward-only. design.md calls this file 0031; that number was taken.
--   * ap_ops has no grant on any workspace table (0029, 0034). Cross-workspace reads go only through the functions below,
--     which return aggregates and workspace-level fields: never a row or field about a person (CR1-P9). Each function's
--     result columns are a fixed allow-list, checked by tests/unit/ops-functions-pg.test.ts.
--   * Owner: ap_ops_definer, a NOLOGIN role with BYPASSRLS (it reads every workspace, as ap_demo_purger does for the purge).
--     It may SELECT the tables it counts, INSERT into jobs (the purge job) and ops_audit, and nothing else. Every function is
--     SECURITY DEFINER with SET search_path = pg_catalog, public, is revoked from PUBLIC and may be executed by ap_ops only.
--   * ops_workspace_summary(): one row per workspace. plan_code is NULL until workspace_plans arrives (phase M). demo is true
--     for a Demo_Copy (demo_expires_at set).
--   * ops_usage(month): per workspace, the counters that exist today, by key (the names follow plan_limits where the meaning
--     is the same, CR1-R56.1):
--       members          active members now (removed_at IS NULL)
--       events           Events now
--       mcp_keys         MCP_Keys now that are not revoked
--       captures_month   captures created in the month (UTC)
--       imports_month    imports started in the month (UTC)
--       ai_tokens_month  tokens counted by the AI Gateway's daily budget (ai_usage) on the month's UTC days
--       ai_calls_month   answered model calls (ai_usage_calls) on the month's UTC days
--     Every workspace gets every key, 0 when nothing was counted. Any day of the month may be passed.
--   * ops_ai_usage(from, to): the ai_usage_calls rows of the UTC days from..to inclusive (at most 367 days): workspace, day,
--     purpose, model, input and output tokens as the provider reported them, and the number of calls.
--   * ops_storage_bytes(): per workspace, the bytes its rows take in the database (pg_column_size of each row, after TOAST
--     compression, over every table with a workspace_id), without indexes. Files in S3 are not counted: none are kept per
--     workspace (imports are read and dropped).
--   * ops_job_stats(): per job kind (queue) and state: the count, the age of the oldest row, and for the failed state the
--     failures of the last 24 hours as { error_code: count }. jobs gets two columns for it: failed_at (set when a job turns
--     failed) and error_code (a short code such as pg_42501, TypeError or lease_expired, written by runJob in
--     src/platform/jobs; the check allows letters, digits and underscores only, so no error text can be stored there).
--     Jobs that failed before this migration have no failed_at and are not in the 24-hour counts. last_error is never
--     returned.
--   * ops_demo_stats(): the number of Demo_Copies, the age of the oldest and the bytes they take (as ops_storage_bytes).
--   * ops_queue_demo_purge(operator): queues the existing hourly purge job (queue demo_cleanup, src/modules/scheduler-jobs)
--     now, in the oldest workspace that is not a Demo_Copy (the handler skips its own workspace), and writes exactly one
--     ops_audit row (CR1-R53.5, CR1-P12). A disabled or unknown operator is refused. Returns the job id.
--   * Not here (phase M): ops_assign_plan, ops_add_charge, ops_close_plan_request.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ap_ops_definer') THEN
    CREATE ROLE ap_ops_definer NOLOGIN BYPASSRLS;
  END IF;
END
$$;

GRANT ap_ops_definer TO ap_migrator;
GRANT USAGE ON SCHEMA public TO ap_ops_definer;

SET ROLE ap_migrator;

-- ─── jobs: when a job failed, and a short error code ───

ALTER TABLE jobs ADD COLUMN failed_at timestamptz;
ALTER TABLE jobs ADD COLUMN error_code text CHECK (error_code IS NULL OR error_code ~ '^[A-Za-z0-9_]{1,64}$');
CREATE INDEX jobs_failed_at_idx ON jobs (failed_at) WHERE failed_at IS NOT NULL;

-- claim_job (0006) fails a job whose lease expired too often with the text 'worker lease expired after N attempts' and no
-- code; runJob passes its own code. A job that turns failed without one gets 'error'.
CREATE FUNCTION jobs_failure_stamp() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.last_error LIKE 'worker lease expired%' THEN
    NEW.error_code := 'lease_expired';
  END IF;
  IF NEW.status = 'failed' THEN
    IF OLD.status IS DISTINCT FROM 'failed' THEN
      NEW.failed_at := now();
    END IF;
    NEW.error_code := coalesce(NEW.error_code, 'error');
  ELSE
    NEW.failed_at := NULL;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER jobs_failure_stamp BEFORE UPDATE ON jobs
  FOR EACH ROW EXECUTE FUNCTION jobs_failure_stamp();

-- ─── Read functions ───

CREATE FUNCTION ops_workspace_summary()
RETURNS TABLE (id uuid, name text, plan_code text, member_count bigint, created_at timestamptz, sandbox boolean, demo boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.id, w.name, NULL::text,
    (SELECT count(*) FROM public.members m WHERE m.workspace_id = w.id AND m.removed_at IS NULL),
    w.created_at, w.sandbox, w.demo_expires_at IS NOT NULL
  FROM public.workspaces w
  ORDER BY w.created_at, w.id
$$;

CREATE FUNCTION ops_usage(p_month date)
RETURNS TABLE (workspace_id uuid, key text, value bigint)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH b AS (
    SELECT date_trunc('month', p_month::timestamp) AS m_start, date_trunc('month', p_month::timestamp) + interval '1 month' AS m_end
  ),
  counted AS (
    SELECT m.workspace_id, 'members'::text AS key, count(*) AS value FROM public.members m WHERE m.removed_at IS NULL GROUP BY m.workspace_id
    UNION ALL
    SELECT e.workspace_id, 'events', count(*) FROM public.events e GROUP BY e.workspace_id
    UNION ALL
    SELECT t.workspace_id, 'mcp_keys', count(*) FROM public.public_tokens t WHERE t.kind = 'mcp_key' AND t.revoked_at IS NULL GROUP BY t.workspace_id
    UNION ALL
    SELECT c.workspace_id, 'captures_month', count(*) FROM public.captures c, b
      WHERE c.created_at >= b.m_start AT TIME ZONE 'UTC' AND c.created_at < b.m_end AT TIME ZONE 'UTC' GROUP BY c.workspace_id
    UNION ALL
    SELECT i.workspace_id, 'imports_month', count(*) FROM public.imports i, b
      WHERE i.created_at >= b.m_start AT TIME ZONE 'UTC' AND i.created_at < b.m_end AT TIME ZONE 'UTC' GROUP BY i.workspace_id
    UNION ALL
    SELECT a.workspace_id, 'ai_tokens_month', sum(a.tokens)::bigint FROM public.ai_usage a, b
      WHERE a.day >= b.m_start::date AND a.day < b.m_end::date GROUP BY a.workspace_id
    UNION ALL
    SELECT u.workspace_id, 'ai_calls_month', sum(u.calls)::bigint FROM public.ai_usage_calls u, b
      WHERE u.day >= b.m_start::date AND u.day < b.m_end::date GROUP BY u.workspace_id
  )
  SELECT w.id, k.key, coalesce(c.value, 0)::bigint
  FROM public.workspaces w
  CROSS JOIN (VALUES ('members'), ('events'), ('mcp_keys'), ('captures_month'), ('imports_month'), ('ai_tokens_month'), ('ai_calls_month')) AS k (key)
  LEFT JOIN counted c ON c.workspace_id = w.id AND c.key = k.key
  ORDER BY w.id, k.key
$$;

CREATE FUNCTION ops_ai_usage(p_from date, p_to date)
RETURNS TABLE (workspace_id uuid, day date, purpose text, model text, input_tokens bigint, output_tokens bigint, calls bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'the range must be from a day to the same or a later day, at most 367 days' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
    SELECT u.workspace_id, u.day, u.purpose, u.model, u.input_tokens, u.output_tokens, u.calls
    FROM public.ai_usage_calls u
    WHERE u.day >= p_from AND u.day <= p_to
    ORDER BY u.day, u.workspace_id, u.purpose, u.model;
END
$$;

-- Every table with a workspace_id column, as in purge_demo_workspace (0032). tests/unit/ops-functions-pg.test.ts checks the
-- list against the catalog, so a new tenant table must be added here (and granted below) in its migration.
CREATE FUNCTION ops_storage_bytes()
RETURNS TABLE (workspace_id uuid, bytes bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_tables text[] := ARRAY[
    'guardian_requests', 'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'erasure_requests', 'consent_receipts', 'captures',
    'interactions', 'opportunity_stage_history', 'opportunities', 'next_actions', 'drafts', 'merges', 'facts', 'identities',
    'source_items', 'imports', 'people', 'organisations', 'events', 'public_tokens', 'ai_usage_calls', 'ai_usage', 'invites',
    'jobs', 'members'
  ];
  v_sizes text;
BEGIN
  SELECT string_agg(format('SELECT t.workspace_id, sum(pg_column_size(t.*))::bigint AS size FROM public.%I t GROUP BY t.workspace_id', x), ' UNION ALL ')
    INTO v_sizes FROM unnest(v_tables) AS x;
  RETURN QUERY EXECUTE
    'SELECT w.id, coalesce(sum(s.size), 0)::bigint FROM public.workspaces w LEFT JOIN (' || v_sizes || ') s ON s.workspace_id = w.id '
    'GROUP BY w.id ORDER BY w.id';
END
$$;

CREATE FUNCTION ops_job_stats()
RETURNS TABLE (kind text, state text, count bigint, oldest_age interval, failures_24h jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT j.queue, j.status, count(*), now() - min(j.created_at),
    CASE WHEN j.status = 'failed' THEN coalesce((
      SELECT jsonb_object_agg(f.error_code, f.n)
      FROM (
        SELECT coalesce(x.error_code, 'error') AS error_code, count(*) AS n
        FROM public.jobs x
        WHERE x.queue = j.queue AND x.status = 'failed' AND x.failed_at > now() - interval '24 hours'
        GROUP BY 1
      ) f
    ), '{}'::jsonb) ELSE '{}'::jsonb END
  FROM public.jobs j
  GROUP BY j.queue, j.status
  ORDER BY j.queue, j.status
$$;

CREATE FUNCTION ops_demo_stats()
RETURNS TABLE (count bigint, oldest_age interval, bytes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT count(*), now() - min(w.created_at), coalesce(sum(s.bytes), 0)::bigint
  FROM public.workspaces w
  LEFT JOIN public.ops_storage_bytes() s ON s.workspace_id = w.id
  WHERE w.demo_expires_at IS NOT NULL
$$;

-- ─── Write function: queue the demo purge ───

CREATE FUNCTION ops_queue_demo_purge(p_operator_id uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_disabled boolean;
  v_workspace uuid;
  v_job uuid := public.uuid_v7();
BEGIN
  SELECT o.disabled INTO v_disabled FROM public.operators o WHERE o.id = p_operator_id;
  IF NOT FOUND OR v_disabled THEN
    RAISE EXCEPTION 'not an active operator' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- The handler purges every expired copy except its own workspace, so prefer a workspace that is not a Demo_Copy, then a
  -- live copy, then an expired one.
  SELECT w.id INTO v_workspace
  FROM public.workspaces w
  ORDER BY (w.demo_expires_at IS NOT NULL), (w.demo_expires_at IS NOT NULL AND w.demo_expires_at <= now()), w.created_at, w.id
  LIMIT 1;
  IF v_workspace IS NULL THEN
    RAISE EXCEPTION 'there is no workspace to run the demo purge job in' USING ERRCODE = 'no_data_found';
  END IF;

  INSERT INTO public.jobs (id, workspace_id, queue, idempotency_key)
  VALUES (v_job, v_workspace, 'demo_cleanup', 'ops:' || v_job::text);

  INSERT INTO public.ops_audit (operator_id, action, target_kind, target_id, before, after)
  VALUES (p_operator_id, 'demo_purge_queued', 'job', v_job::text, NULL,
    jsonb_build_object('queue', 'demo_cleanup', 'workspace_id', v_workspace));

  RETURN v_job;
END
$$;

-- ─── Owner and grants ───

GRANT SELECT ON
  guardian_requests, review_items, consent_events, ledger_checkpoints, audit_log, erasure_requests, consent_receipts, captures,
  interactions, opportunity_stage_history, opportunities, next_actions, drafts, merges, facts, identities,
  source_items, imports, people, organisations, events, public_tokens, ai_usage_calls, ai_usage, invites,
  jobs, members, workspaces, operators
  TO ap_ops_definer;
GRANT INSERT ON jobs, ops_audit TO ap_ops_definer;

GRANT CREATE ON SCHEMA public TO ap_ops_definer;
ALTER FUNCTION ops_workspace_summary() OWNER TO ap_ops_definer;
ALTER FUNCTION ops_usage(date) OWNER TO ap_ops_definer;
ALTER FUNCTION ops_ai_usage(date, date) OWNER TO ap_ops_definer;
ALTER FUNCTION ops_storage_bytes() OWNER TO ap_ops_definer;
ALTER FUNCTION ops_job_stats() OWNER TO ap_ops_definer;
ALTER FUNCTION ops_demo_stats() OWNER TO ap_ops_definer;
ALTER FUNCTION ops_queue_demo_purge(uuid) OWNER TO ap_ops_definer;
REVOKE CREATE ON SCHEMA public FROM ap_ops_definer;

REVOKE ALL ON FUNCTION ops_workspace_summary(), ops_usage(date), ops_ai_usage(date, date), ops_storage_bytes(), ops_job_stats(),
  ops_demo_stats(), ops_queue_demo_purge(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops_workspace_summary(), ops_usage(date), ops_ai_usage(date, date), ops_storage_bytes(), ops_job_stats(),
  ops_demo_stats(), ops_queue_demo_purge(uuid) TO ap_ops;

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010 and later) so the append-only check sees the guard in this file:
-- ops_queue_demo_purge writes ops_audit. Behaviour is unchanged.
CREATE OR REPLACE TRIGGER ops_audit_no_update_delete BEFORE UPDATE OR DELETE ON ops_audit
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
-- The grant list names the append-only tables (SELECT only), so their guards are re-stated as well.
CREATE OR REPLACE TRIGGER cr_append_only_rows BEFORE UPDATE OR DELETE ON consent_receipts
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER ce_append_only_rows BEFORE UPDATE OR DELETE ON consent_events
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER ledger_checkpoints_no_update_delete BEFORE UPDATE OR DELETE ON ledger_checkpoints
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER opportunity_stage_history_no_update_delete BEFORE UPDATE OR DELETE ON opportunity_stage_history
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

RESET ROLE;
