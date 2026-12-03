-- 0044: card batch upload (CR-02 task W2-E6; CR2-R22.1, CR2-R22.2; original AC-R4.1, AC-R4.2a, AC-R4.2b, AC-R4.8).
-- Forward-only.
--   * card_batches (tenant table): one batch of up to 200 card photos for one event. It is made with the number of cards and
--     the estimated AI cost of reading them (estimate_micros: millionths of a rupee, from each card's token budgets and the
--     configured rate, src/modules/cards/batch.ts), and nothing is read until a member confirms it (confirmed_at). simulated
--     says the cards are read by the Simulator (Sandbox_Mode, or AI that is not live), so the estimate is zero. card_given is
--     the member's answer to "These people gave me their cards for a follow-up" (unchecked by default): only a confirmed
--     batch can say yes, and every card of the batch then records the basis card_given; otherwise not_asked (AC-R4.8).
--     source 'sample' is the demo copy's "Upload 12 sample cards": the App adds the 12 photos itself when it is confirmed.
--     created_by is the member who made it. Forced RLS with the workspace policy. ap_app may read and insert, and update only
--     confirmed_at and card_given; no DELETE.
--   * captures.batch_id: the batch a capture came from, or NULL for an Expo Mode capture. Each card of a batch is an ordinary
--     capture, so the capture_process job and the card review handle it as before.
--   * card_batches_guard (BEFORE INSERT OR UPDATE, runs as the caller, so forced RLS applies to its reads): the event and the
--     member must be rows of the batch's own workspace (a foreign key alone would accept another workspace's id), and a
--     confirmed batch cannot change.
--   * captures_batch_guard (BEFORE INSERT OR UPDATE OF batch_id on captures): a capture may join only a confirmed batch of its
--     own workspace and event, never more captures than the batch's count (the batch row is locked while counting, so two
--     uploads at once cannot pass it), and a capture never moves to another batch.
--   * purge_demo_workspace and ops_storage_bytes (0037) are replaced with card_batches in their lists, after captures (which
--     reference it) and before events and members (which it references).

SET ROLE ap_migrator;

CREATE TABLE card_batches (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  event_id uuid NOT NULL REFERENCES events (id),
  count integer NOT NULL CHECK (count BETWEEN 1 AND 200),
  estimate_micros bigint NOT NULL CHECK (estimate_micros >= 0),
  simulated boolean NOT NULL,
  source text NOT NULL DEFAULT 'upload' CHECK (source IN ('upload', 'sample')),
  card_given boolean NOT NULL DEFAULT false,
  confirmed_at timestamptz,
  created_by uuid NOT NULL REFERENCES members (id),
  created_at timestamptz NOT NULL,
  CHECK (NOT simulated OR estimate_micros = 0),
  CHECK (confirmed_at IS NOT NULL OR NOT card_given)
);
ALTER TABLE card_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_batches FORCE ROW LEVEL SECURITY;
CREATE POLICY card_batches_workspace_isolation ON card_batches
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
-- An event's batches, newest first (the batch list on /events/[id]/cards).
CREATE INDEX card_batches_event_idx ON card_batches (workspace_id, event_id, created_at);

ALTER TABLE captures ADD COLUMN batch_id uuid REFERENCES card_batches (id);
CREATE INDEX captures_batch_idx ON captures (workspace_id, batch_id) WHERE batch_id IS NOT NULL;

CREATE FUNCTION card_batches_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.confirmed_at IS NOT NULL THEN
      RAISE EXCEPTION 'card batch is confirmed: it cannot change' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  PERFORM 1 FROM public.events e WHERE e.id = NEW.event_id AND e.workspace_id = NEW.workspace_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card batch: the event is not in this workspace' USING ERRCODE = 'foreign_key_violation';
  END IF;
  PERFORM 1 FROM public.members m WHERE m.id = NEW.created_by AND m.workspace_id = NEW.workspace_id AND m.removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card batch: the member is not in this workspace' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER card_batches_guard BEFORE INSERT OR UPDATE ON card_batches
  FOR EACH ROW EXECUTE FUNCTION card_batches_guard();

CREATE FUNCTION captures_batch_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_count integer;
  v_taken integer;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.batch_id IS NOT NULL AND NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
    RAISE EXCEPTION 'capture: the batch of a capture cannot change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.batch_id IS NULL OR (TG_OP = 'UPDATE' AND NEW.batch_id IS NOT DISTINCT FROM OLD.batch_id) THEN
    RETURN NEW;
  END IF;
  SELECT b.count INTO v_count FROM public.card_batches b
  WHERE b.id = NEW.batch_id AND b.workspace_id = NEW.workspace_id AND b.event_id = NEW.event_id AND b.confirmed_at IS NOT NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'capture: the batch is not a confirmed batch of this event' USING ERRCODE = 'foreign_key_violation';
  END IF;
  SELECT count(*) INTO v_taken FROM public.captures c WHERE c.workspace_id = NEW.workspace_id AND c.batch_id = NEW.batch_id;
  IF v_taken >= v_count THEN
    RAISE EXCEPTION 'capture: the batch already holds all its cards' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER captures_batch_guard BEFORE INSERT OR UPDATE OF batch_id ON captures
  FOR EACH ROW EXECUTE FUNCTION captures_batch_guard();

GRANT SELECT, INSERT ON card_batches TO ap_app;
GRANT UPDATE (confirmed_at, card_given) ON card_batches TO ap_app;
GRANT SELECT, DELETE ON card_batches TO ap_demo_purger;
GRANT SELECT ON card_batches TO ap_ops_definer;

-- ─── Storage per workspace (0037 with card_batches) ───
-- Owned by ap_ops_definer; replacing it keeps that owner, which needs CREATE on the schema while it happens.
-- tests/unit/ops-functions-pg.test.ts checks the list against the catalog.
GRANT CREATE ON SCHEMA public TO ap_ops_definer;
CREATE OR REPLACE FUNCTION ops_storage_bytes()
RETURNS TABLE (workspace_id uuid, bytes bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_tables text[] := ARRAY[
    -- 0040 (W2-J5, W2-J6): kept, because this replacement runs after 0040 (CR-02 Wave 2 integration).
    'go_live_events', 'workspace_own_identifiers',
    'reminders',
    -- 0039 (W2-H1, W2-H2): campaign members and waves reference campaigns, people, drafts and members.
    'campaign_members', 'campaign_waves',
    'plan_requests', 'workspace_charges', 'workspace_plans', 'usage_counters',
    'guardian_requests', 'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'erasure_requests', 'consent_receipts',
    -- 0041 (W2-F4): handshake tokens reference captures.
    'capture_handshake_tokens', 'captures',
    'card_batches',
    'interactions', 'opportunity_stage_history', 'opportunities', 'next_actions', 'drafts', 'merges', 'facts', 'identities',
    -- 0039: campaigns, after the drafts that name them and before members.
    'campaigns',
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
REVOKE CREATE ON SCHEMA public FROM ap_ops_definer;

-- ─── Demo purge (0037 with card_batches after captures) ───
GRANT CREATE ON SCHEMA public TO ap_demo_purger;
CREATE OR REPLACE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
    -- 0040 (W2-J5, W2-J6): kept, because this replacement runs after 0040 (CR-02 Wave 2 integration).
    'go_live_events', 'workspace_own_identifiers',
    'reminders',
    -- 0039 (W2-H1, W2-H2): campaign members and waves reference campaigns, people, drafts and members.
    'campaign_members', 'campaign_waves',
    'plan_requests', 'workspace_charges', 'workspace_plans', 'usage_counters',
    'guardian_requests', 'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'erasure_requests', 'consent_receipts',
    -- 0041 (W2-F4): handshake tokens reference captures.
    'capture_handshake_tokens', 'captures',
    'card_batches',
    'interactions', 'opportunity_stage_history', 'opportunities', 'next_actions', 'drafts', 'merges', 'facts', 'identities',
    -- 0039: campaigns, after the drafts that name them and before members.
    'campaigns',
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

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010 and later) so the append-only check sees the guard in this file: the
-- purge and storage functions name the append-only tables. Behaviour is unchanged.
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
CREATE OR REPLACE TRIGGER go_live_events_no_update_delete BEFORE UPDATE OR DELETE ON go_live_events
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

RESET ROLE;
