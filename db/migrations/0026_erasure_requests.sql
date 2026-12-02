-- 0026: erasure requests from the receipt page (CR1-R42.4, OD-K = A). Forward-only.
-- Outside a demo copy, "Erase my personal details" records a request that the owner completes from Today ("Complete erasure"),
-- which runs erase_person (0025). due_at is fixed at 30 days after the request, the period stated on the receipt page. One open
-- request per person: a second click finds the open one. A completed request keeps who completed it and when.
-- The app may insert requests and set only completed_at and completed_by; nothing deletes a request except the demo purge.
-- purge_demo_workspace is replaced to delete the new table before the people, receipts and members it references.

SET ROLE ap_migrator;

CREATE TABLE erasure_requests (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id uuid NOT NULL REFERENCES people (id),
  receipt_id uuid REFERENCES consent_receipts (id),
  requested_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL,
  completed_at timestamptz,
  completed_by uuid REFERENCES members (id),
  CHECK (due_at = requested_at + interval '30 days'),
  CHECK (completed_by IS NULL OR completed_at IS NOT NULL)
);
ALTER TABLE erasure_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE erasure_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY erasure_requests_workspace_isolation ON erasure_requests
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE UNIQUE INDEX erasure_requests_one_open_idx ON erasure_requests (workspace_id, person_id) WHERE completed_at IS NULL;
CREATE INDEX erasure_requests_due_idx ON erasure_requests (workspace_id, due_at) WHERE completed_at IS NULL;
GRANT SELECT, INSERT ON erasure_requests TO ap_app;
GRANT UPDATE (completed_at, completed_by) ON erasure_requests TO ap_app;

-- The function is owned by ap_demo_purger; replacing it keeps that owner, which needs CREATE on the schema while it happens.
-- The list is the 0022 list with erasure_requests before consent_receipts, which it references.
GRANT CREATE ON SCHEMA public TO ap_demo_purger;
CREATE OR REPLACE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
    'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'erasure_requests', 'consent_receipts', 'captures',
    'interactions', 'opportunity_stage_history', 'opportunities', 'next_actions', 'drafts', 'merges', 'facts', 'identities',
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

  DELETE FROM public.sessions s USING public.users u WHERE s.user_id = u.id AND u.home_workspace_id = p_workspace_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('sessions', v_n);
  DELETE FROM public.users WHERE home_workspace_id = p_workspace_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('users', v_n);

  DELETE FROM public.workspaces WHERE id = p_workspace_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('workspaces', v_n);

  PERFORM set_config('ap.demo_purge_workspace', '', true);
  RAISE LOG 'purged demo workspace %: %', p_workspace_id, v_counts;
  RETURN v_counts;
END
$$;

REVOKE CREATE ON SCHEMA public FROM ap_demo_purger;

GRANT SELECT, DELETE ON erasure_requests TO ap_demo_purger;

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010, 0017, 0022 and 0025) so the H3 append-only check sees the guard in this
-- file: the table above references consent_receipts and the purge names the append-only tables. Their behaviour is unchanged.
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
