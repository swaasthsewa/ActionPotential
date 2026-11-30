-- 0010: purges one expired Demo_Copy workspace for the hourly cleanup job (AC-R13.2b, AC-R32.6). Forward-only.
-- Owner choice 2 in docs/decisions.md. purge_demo_workspace(uuid) is SECURITY DEFINER and owned by ap_demo_purger, a
-- NOLOGIN role with BYPASSRLS and only SELECT and DELETE on the tenant tables. The append-only trigger function
-- reject_mutation() lets a row DELETE through only when the current user is ap_demo_purger and the session-local flag
-- ap.demo_purge_workspace names the row's workspace. UPDATE and TRUNCATE are always rejected.
-- The function refuses unless the workspace has demo_expires_at in the past, measured with the database clock.
-- Every table with a workspace_id column must be in the list below (tests/unit/migrations.test.ts enforces it).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ap_demo_purger') THEN
    CREATE ROLE ap_demo_purger NOLOGIN BYPASSRLS;
  END IF;
END
$$;

GRANT ap_demo_purger TO ap_migrator;
GRANT USAGE ON SCHEMA public TO ap_demo_purger;

SET ROLE ap_migrator;

CREATE OR REPLACE FUNCTION reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND TG_LEVEL = 'ROW'
     AND current_user = 'ap_demo_purger'
     AND OLD.workspace_id::text = nullif(current_setting('ap.demo_purge_workspace', true), '') THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % rejected', TG_TABLE_NAME, TG_OP USING ERRCODE = 'integrity_constraint_violation';
END
$$;

-- Recreated with the 0003 names so the append-only guard sees the triggers in this file.
DROP TRIGGER IF EXISTS cr_append_only_rows ON consent_receipts;
CREATE TRIGGER cr_append_only_rows BEFORE UPDATE OR DELETE ON consent_receipts
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
DROP TRIGGER IF EXISTS ce_append_only_rows ON consent_events;
CREATE TRIGGER ce_append_only_rows BEFORE UPDATE OR DELETE ON consent_events
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
DROP TRIGGER IF EXISTS ledger_checkpoints_no_update_delete ON ledger_checkpoints;
CREATE TRIGGER ledger_checkpoints_no_update_delete BEFORE UPDATE OR DELETE ON ledger_checkpoints
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
DROP TRIGGER IF EXISTS audit_log_no_update_delete ON audit_log;
CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

CREATE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
    'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'consent_receipts',
    'interactions', 'opportunities', 'next_actions', 'drafts', 'merges', 'facts', 'identities',
    'source_items', 'imports', 'people', 'organisations', 'events', 'public_tokens', 'ai_usage',
    'jobs', 'members'
  ];
  v_table text;
  v_n bigint;
  v_counts jsonb := '{}'::jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_workspace_id::text, 0));

  SELECT w.demo_expires_at INTO v_expires FROM public.workspaces w WHERE w.id = p_workspace_id;
  IF NOT FOUND THEN
    RETURN NULL; -- already gone
  END IF;
  IF v_expires IS NULL OR v_expires > now() THEN
    RAISE EXCEPTION 'workspace is not an expired demo copy' USING ERRCODE = 'insufficient_privilege';
  END IF;

  PERFORM set_config('ap.demo_purge_workspace', p_workspace_id::text, true);

  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('DELETE FROM public.%I WHERE workspace_id = $1', v_table) USING p_workspace_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object(v_table, v_n);
  END LOOP;

  DELETE FROM public.workspaces WHERE id = p_workspace_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('workspaces', v_n);

  PERFORM set_config('ap.demo_purge_workspace', '', true);
  RAISE LOG 'purged demo workspace %: %', p_workspace_id, v_counts;
  RETURN v_counts;
END
$$;

GRANT SELECT, DELETE ON
  review_items, consent_events, ledger_checkpoints, audit_log, consent_receipts,
  interactions, opportunities, next_actions, drafts, merges, facts, identities,
  source_items, imports, people, organisations, events, public_tokens, ai_usage,
  jobs, members, workspaces
  TO ap_demo_purger;

GRANT CREATE ON SCHEMA public TO ap_demo_purger;
ALTER FUNCTION purge_demo_workspace(uuid) OWNER TO ap_demo_purger;
REVOKE CREATE ON SCHEMA public FROM ap_demo_purger;
REVOKE ALL ON FUNCTION purge_demo_workspace(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_demo_workspace(uuid) TO ap_app;

RESET ROLE;
