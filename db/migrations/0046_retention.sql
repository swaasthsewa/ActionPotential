-- 0046: the retention job (CR-02 task W3-L8; CR2-R42.1; original task 36, AC-R40.1 to AC-R40.3, AC-R32.8; CR1-R50.5).
-- Forward-only. The daily job (retention_daily, src/platform/jobs/retention.ts) applies what the receipt page says about how
-- long a person's details are kept; the periods come from the job (src/modules/consent/retention.ts), never from this file.
--   * people.legal_hold_reason and legal_hold_at: "unless the law requires us to keep them". A person with a hold is never
--     erased by the job (the owner can still erase them); the job counts them as held. Both are set together, or neither.
--   * source_items.text_redacted_at: when the job removed the item's text and author label (365 days after it was stored).
--     Facts keep their pointer to the item (source_ref) but lose their quote, so no copy of the text is left.
--   * retention_runs (tenant table): one row per workspace and day the job ran, with counts only (people erased, people held,
--     items redacted): no name, contact or text. Several runs on one day add to the same row. Forced RLS with the workspace
--     policy; ap_app may read, insert and update it (the job's upsert); the demo purge deletes it with the copy.
--   * retention_due(workspace, now, withdrawn_days, said_no_days, limit): who the job erases now, and why. SECURITY INVOKER,
--     STABLE, run as ap_app inside the workspace (forced RLS applies to every read). A person is due when, and they are not
--     erased already:
--       erasure_request  an open erasure request reached its due date ("We complete an erasure request within 30 days");
--       withdrawn        every purpose the person had a receipt for is withdrawn (the gate's rule: a purpose is live while a
--                        grant follows its newest withdrawal), and the newest withdrawal is withdrawn_days old;
--       clear_no         the person's newest inbound message was a clear no, said_no_days ago, and no receipt was recorded
--                        after it ("while you are happy to be contacted, and for 365 days after that").
--     `held` is true for a person with a legal hold: the job skips them.
--   * retention_redact_source_text(workspace, before, limit): removes the text and author label of up to `limit` items stored
--     at or before `before`, and the quotes of the facts that point at them. Returns how many items it redacted. SECURITY
--     INVOKER: ap_app already holds UPDATE on both tables, and forced RLS keeps it inside the workspace.
--   * Consent receipts and events, ledger checkpoints and the audit log are never deleted or changed here (append-only).
--   * purge_demo_workspace and ops_storage_bytes (0044) are replaced with retention_runs first in their lists.

SET ROLE ap_migrator;

-- ─── Legal hold and redaction marks ───

ALTER TABLE people ADD COLUMN legal_hold_reason text CHECK (legal_hold_reason IS NULL OR char_length(legal_hold_reason) BETWEEN 1 AND 500);
ALTER TABLE people ADD COLUMN legal_hold_at timestamptz;
ALTER TABLE people ADD CONSTRAINT people_legal_hold_pair CHECK ((legal_hold_reason IS NULL) = (legal_hold_at IS NULL));

ALTER TABLE source_items ADD COLUMN text_redacted_at timestamptz;
CREATE INDEX source_items_retention_idx ON source_items (workspace_id, created_at) WHERE text_redacted_at IS NULL;

-- ─── retention_runs ───

CREATE TABLE retention_runs (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  run_on date NOT NULL,
  last_run_at timestamptz NOT NULL DEFAULT now(),
  erased_people integer NOT NULL DEFAULT 0 CHECK (erased_people >= 0),
  held_people integer NOT NULL DEFAULT 0 CHECK (held_people >= 0),
  redacted_items integer NOT NULL DEFAULT 0 CHECK (redacted_items >= 0),
  UNIQUE (workspace_id, run_on)
);
ALTER TABLE retention_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE retention_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY retention_runs_workspace_isolation ON retention_runs
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON retention_runs TO ap_app;
GRANT SELECT, DELETE ON retention_runs TO ap_demo_purger;
GRANT SELECT ON retention_runs TO ap_ops_definer;

-- ─── retention_due ───

CREATE FUNCTION retention_due(p_workspace uuid, p_now timestamptz, p_withdrawn_days integer, p_said_no_days integer, p_limit integer DEFAULT 100)
RETURNS TABLE (person_id uuid, reason text, since timestamptz, held boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  WITH purposes AS (
    SELECT r.person_id, r.purpose,
           max(e.seq) FILTER (WHERE e.kind = 'withdrawn') AS withdrawn_seq,
           max(e.at) FILTER (WHERE e.kind = 'withdrawn') AS withdrawn_at,
           max(e.seq) FILTER (WHERE e.kind = 'granted') AS granted_seq
    FROM public.consent_receipts r
    JOIN public.consent_events e ON e.workspace_id = r.workspace_id AND e.receipt_id = r.id
    WHERE r.workspace_id = p_workspace
    GROUP BY r.person_id, r.purpose
  ),
  withdrawn AS (
    SELECT s.person_id, max(s.withdrawn_at) AS since
    FROM purposes s
    GROUP BY s.person_id
    HAVING bool_and(coalesce(s.granted_seq, 0) <= coalesce(s.withdrawn_seq, 0)) AND max(s.withdrawn_at) IS NOT NULL
  ),
  newest_inbound AS (
    SELECT DISTINCT ON (i.person_id) i.person_id, i.occurred_at, i.clear_no
    FROM public.interactions i
    WHERE i.workspace_id = p_workspace AND i.direction = 'inbound'
    ORDER BY i.person_id, i.occurred_at DESC, i.id DESC
  ),
  said_no AS (
    SELECT n.person_id, n.occurred_at AS since
    FROM newest_inbound n
    WHERE n.clear_no IS TRUE
      AND NOT EXISTS (
        SELECT 1 FROM public.consent_receipts r
        WHERE r.workspace_id = p_workspace AND r.person_id = n.person_id AND r.captured_at > n.occurred_at
      )
  ),
  requested AS (
    SELECT q.person_id, min(q.due_at) AS since
    FROM public.erasure_requests q
    WHERE q.workspace_id = p_workspace AND q.completed_at IS NULL
    GROUP BY q.person_id
  ),
  due AS (
    SELECT q.person_id, 'erasure_request'::text AS reason, q.since, 1 AS rank FROM requested q WHERE q.since <= p_now
    UNION ALL
    SELECT w.person_id, 'withdrawn', w.since, 2 FROM withdrawn w WHERE w.since <= p_now - make_interval(days => p_withdrawn_days)
    UNION ALL
    SELECT n.person_id, 'clear_no', n.since, 3 FROM said_no n WHERE n.since <= p_now - make_interval(days => p_said_no_days)
  ),
  chosen AS (
    SELECT DISTINCT ON (d.person_id) d.person_id, d.reason, d.since, p.legal_hold_reason IS NOT NULL AS held
    FROM due d
    JOIN public.people p ON p.workspace_id = p_workspace AND p.id = d.person_id AND p.status <> 'erased'
    ORDER BY d.person_id, d.rank
  )
  SELECT c.person_id, c.reason, c.since, c.held FROM chosen c
  ORDER BY c.held, c.since, c.person_id
  LIMIT greatest(coalesce(p_limit, 100), 0)
$$;
REVOKE ALL ON FUNCTION retention_due(uuid, timestamptz, integer, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION retention_due(uuid, timestamptz, integer, integer, integer) TO ap_app;

-- ─── retention_redact_source_text ───

CREATE FUNCTION retention_redact_source_text(p_workspace uuid, p_before timestamptz, p_limit integer DEFAULT 500) RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE
  v_ids uuid[];
  v_refs text[];
  v_n integer;
BEGIN
  SELECT coalesce(array_agg(s.id), '{}') INTO v_ids FROM (
    SELECT i.id FROM public.source_items i
    WHERE i.workspace_id = p_workspace AND i.created_at <= p_before AND i.text_redacted_at IS NULL
      AND (i.text IS NOT NULL OR i.author_label IS NOT NULL)
    ORDER BY i.created_at, i.id
    LIMIT greatest(coalesce(p_limit, 500), 0)
    FOR UPDATE SKIP LOCKED
  ) s;
  IF cardinality(v_ids) = 0 THEN
    RETURN 0;
  END IF;
  UPDATE public.source_items i SET text = NULL, author_label = NULL, text_redacted_at = now()
  WHERE i.workspace_id = p_workspace AND i.id = ANY(v_ids);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  -- Facts name their item with or without the dashes (as erase_person matches them).
  SELECT array_agg(r.x) INTO v_refs FROM unnest(v_ids) AS u(id) CROSS JOIN LATERAL (VALUES (u.id::text), (replace(u.id::text, '-', ''))) AS r(x);
  UPDATE public.facts f SET quote = NULL
  WHERE f.workspace_id = p_workspace AND f.quote IS NOT NULL AND f.source_ref = ANY(v_refs);
  RETURN v_n;
END
$$;
REVOKE ALL ON FUNCTION retention_redact_source_text(uuid, timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION retention_redact_source_text(uuid, timestamptz, integer) TO ap_app;

-- ─── Storage per workspace (0044 with retention_runs) ───
-- Owned by ap_ops_definer; replacing it keeps that owner, which needs CREATE on the schema while it happens.
-- tests/unit/ops-functions-pg.test.ts checks the list against the catalog.
GRANT CREATE ON SCHEMA public TO ap_ops_definer;
CREATE OR REPLACE FUNCTION ops_storage_bytes()
RETURNS TABLE (workspace_id uuid, bytes bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_tables text[] := ARRAY[
    -- 0046 (W3-L8): the retention job's bookkeeping, which nothing references.
    'retention_runs',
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

-- ─── Demo purge (0044 with retention_runs first) ───
GRANT CREATE ON SCHEMA public TO ap_demo_purger;
CREATE OR REPLACE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
    -- 0046 (W3-L8): the retention job's bookkeeping, which nothing references.
    'retention_runs',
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

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0044) so the append-only check sees the guard in this file: the retention,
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
