-- 0022: closed stages and the stage history (CR1-R31.1, OD-R = A, OD-M = A). Forward-only.
-- opportunities.stage was free text. Every writer so far stores an open stage (the demo seed writes 'negotiating'; no importer
-- writes opportunities), so the CHECK below holds for existing rows. 'won' and 'lost' close a deal: the Revival_Engine lists only
-- the open stages (STAGES in src/modules/revival), so a closed deal is never scored, listed or revived.
--   closed_at: set while the stage is won or lost, NULL while it is open (a reopened deal clears it).
--   closed_value_minor: the value the user confirmed when the deal was won, in paise; only on a won deal.
--   lost_reason: the user's reason, only on a lost deal.
-- opportunity_stage_history: one append-only row per stage change (from, to, by, at), written in the same transaction as the
-- change and its audit row (src/modules/pipeline/pg-store.ts). Forced RLS like every tenant table; reject_mutation() rejects
-- UPDATE, DELETE and TRUNCATE, and lets only the demo purger delete a flagged demo copy's rows (migration 0010).
-- purge_demo_workspace is replaced to delete the new table before opportunities, which it references.

SET ROLE ap_migrator;

ALTER TABLE opportunities ADD CONSTRAINT opportunities_stage_check
  CHECK (stage IN ('new', 'contacted', 'quoted', 'negotiating', 'won', 'lost'));
ALTER TABLE opportunities ADD COLUMN closed_value_minor bigint CHECK (closed_value_minor IS NULL OR closed_value_minor >= 0);
ALTER TABLE opportunities ADD COLUMN lost_reason text CHECK (lost_reason IS NULL OR char_length(lost_reason) <= 500);
ALTER TABLE opportunities ADD COLUMN closed_at timestamptz;
ALTER TABLE opportunities ADD CONSTRAINT opportunities_closed_check CHECK (
  (stage IN ('won', 'lost')) = (closed_at IS NOT NULL)
  AND (closed_value_minor IS NULL OR stage = 'won')
  AND (lost_reason IS NULL OR stage = 'lost')
);

CREATE TABLE opportunity_stage_history (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  opportunity_id uuid NOT NULL REFERENCES opportunities (id),
  from_stage text NOT NULL CHECK (from_stage IN ('new', 'contacted', 'quoted', 'negotiating', 'won', 'lost')),
  to_stage text NOT NULL CHECK (to_stage IN ('new', 'contacted', 'quoted', 'negotiating', 'won', 'lost')),
  by_actor text NOT NULL,
  at timestamptz NOT NULL,
  CHECK (from_stage <> to_stage)
);
ALTER TABLE opportunity_stage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE opportunity_stage_history FORCE ROW LEVEL SECURITY;
CREATE POLICY opportunity_stage_history_workspace_isolation ON opportunity_stage_history
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE TRIGGER opportunity_stage_history_no_update_delete BEFORE UPDATE OR DELETE ON opportunity_stage_history
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER opportunity_stage_history_no_truncate BEFORE TRUNCATE ON opportunity_stage_history
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
CREATE INDEX opportunity_stage_history_opp_idx ON opportunity_stage_history (workspace_id, opportunity_id, at);
GRANT SELECT, INSERT ON opportunity_stage_history TO ap_app;

-- The function is owned by ap_demo_purger; replacing it keeps that owner, which needs CREATE on the schema while it happens.
-- The list is the 0017 list with opportunity_stage_history before opportunities. Its rows are deleted like audit_log's: the
-- purger runs with ap.demo_purge_workspace set, so reject_mutation() lets the flagged workspace's row DELETEs through.
GRANT CREATE ON SCHEMA public TO ap_demo_purger;
CREATE OR REPLACE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
    'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'consent_receipts', 'captures',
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

GRANT SELECT, DELETE ON opportunity_stage_history TO ap_demo_purger;

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010 and 0017) so the H3 append-only check sees the guard in this file: the
-- purge above names the append-only tables. Their behaviour is unchanged.
CREATE OR REPLACE TRIGGER cr_append_only_rows BEFORE UPDATE OR DELETE ON consent_receipts
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER ce_append_only_rows BEFORE UPDATE OR DELETE ON consent_events
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER ledger_checkpoints_no_update_delete BEFORE UPDATE OR DELETE ON ledger_checkpoints
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

RESET ROLE;
