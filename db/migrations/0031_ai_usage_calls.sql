-- 0031: AI usage per purpose and model (CR-01 task 42.2; CR-A01, CR1-R45.3, CR1-R57.2). Forward-only.
--   * ai_usage stays the daily budget total per workspace (reserve and adjust in the AI Gateway's budget store, 0004).
--   * ai_usage_calls is the detail: per workspace, UTC day, purpose and model, the input and output tokens the provider
--     reported and the number of calls. The Gateway and the card reader add one call to it after each model call that
--     answered (src/platform/ai-gateway/budget-store.ts, recordCall: one upsert per call). The /admin AI usage tab shows the
--     split per purpose from it, and costs are worked out from the token counts and the configured rates
--     (AI_COST_PER_1K_INPUT_INR, AI_COST_PER_1K_OUTPUT_INR), so no money is stored here.
--   * The model is the id the text or vision port reports, "simulator" for the Simulators, or "unknown".
--   * Tenant table: workspace_id, forced RLS, the workspace policy. ap_app may read, insert and update (the upsert), never
--     delete. The demo purge deletes the rows of an expired demo copy, so purge_demo_workspace is replaced with the 0028 list
--     plus ai_usage_calls.

SET ROLE ap_migrator;

CREATE TABLE ai_usage_calls (
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  day date NOT NULL,
  purpose text NOT NULL CHECK (purpose ~ '^[a-z][a-z0-9_]{0,63}$'),
  model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 200),
  input_tokens bigint NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens bigint NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  calls bigint NOT NULL DEFAULT 0 CHECK (calls >= 0),
  PRIMARY KEY (workspace_id, day, purpose, model)
);

ALTER TABLE ai_usage_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage_calls FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_usage_calls_workspace_isolation ON ai_usage_calls
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON ai_usage_calls TO ap_app;
GRANT SELECT, DELETE ON ai_usage_calls TO ap_demo_purger;

-- ─── Demo purge ───
-- The function is owned by ap_demo_purger; replacing it keeps that owner, which needs CREATE on the schema while it happens.
-- The list is the 0028 list with ai_usage_calls next to ai_usage.
GRANT CREATE ON SCHEMA public TO ap_demo_purger;
CREATE OR REPLACE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
    'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'erasure_requests', 'consent_receipts', 'captures',
    'interactions', 'opportunity_stage_history', 'opportunities', 'next_actions', 'drafts', 'merges', 'facts', 'identities',
    'source_items', 'imports', 'people', 'organisations', 'events', 'public_tokens', 'ai_usage_calls', 'ai_usage', 'invites',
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

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010, 0017, 0022, 0025, 0026 and 0028) so the H3 append-only check sees
-- the guard in this file: the purge names the append-only tables. Behaviour is unchanged.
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
