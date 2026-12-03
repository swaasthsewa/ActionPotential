-- 0037: user Reminders, any number per person (CR-02 task W1-D1; CR2-R11.1, CR2-R11.2, CR2-P13; design "Reminders").
-- Forward-only.
--   * reminders (tenant table): what a user wants to do about a person, on a calendar day. It is separate from next_actions
--     (the Next_Action_Engine's one open suggestion per person, next_actions_one_open_idx, 0020), which is unchanged: a person
--     may hold any number of open reminders. A reminder is open while done_at is NULL. due_on and snoozed_until are calendar
--     days in the workspace's time zone, and created_at and done_at are written by the App from the workspace Clock (a demo
--     copy's clock offset applies), so neither has a default. note is the user's own free text (at most 500 characters); the
--     audit rows say only whether there is one and how long it is. assignee_id is the member who should act, or NULL.
--     created_by is the actor (a member id, or a system name), as on guardian_requests.
--     Tenant table: workspace_id, forced RLS, the workspace policy. ap_app may read and insert, and update only the columns
--     a user can change (due_on, note, kind, assignee_id, snoozed_until, done_at); no DELETE (a finished reminder keeps its
--     row with done_at). Audit rows are written by the App in the same transaction (src/modules/next-action/reminders-pg-store.ts).
--   * reminders_guard (BEFORE INSERT OR UPDATE, runs as the caller, so forced RLS applies to its reads): the person, and the
--     assignee when there is one, must be rows of the reminder's own workspace (a foreign key alone would accept another
--     workspace's id); a removed member cannot be given a reminder; a done reminder cannot change.
--   * erase_person (0032) is replaced: the person's reminders (and those of everyone merged into them) are deleted with
--     their next actions. ap_eraser gets SELECT and DELETE on reminders.
--   * purge_demo_workspace and ops_storage_bytes (0036) are replaced with reminders in their lists (first: it references
--     people and members).

SET ROLE ap_migrator;

CREATE TABLE reminders (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  person_id uuid NOT NULL REFERENCES people (id),
  due_on date NOT NULL,
  note text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  kind text NOT NULL CHECK (kind IN ('follow_up', 'call', 'meeting', 'other')),
  assignee_id uuid REFERENCES members (id),
  snoozed_until date,
  done_at timestamptz,
  created_by text NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL
);
ALTER TABLE reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminders FORCE ROW LEVEL SECURITY;
CREATE POLICY reminders_workspace_isolation ON reminders
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
-- Today's due list and the morning brief: open reminders by day.
CREATE INDEX reminders_open_due_idx ON reminders (workspace_id, due_on) WHERE done_at IS NULL;
-- A person's reminders (the person page, erasure).
CREATE INDEX reminders_person_idx ON reminders (workspace_id, person_id);

CREATE FUNCTION reminders_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.done_at IS NOT NULL THEN
    RAISE EXCEPTION 'reminder is done: it cannot change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM public.people p WHERE p.id = NEW.person_id AND p.workspace_id = NEW.workspace_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'reminder: the person is not in this workspace' USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;
  IF NEW.assignee_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.assignee_id IS DISTINCT FROM OLD.assignee_id) THEN
    PERFORM 1 FROM public.members m WHERE m.id = NEW.assignee_id AND m.workspace_id = NEW.workspace_id AND m.removed_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'reminder: the assignee is not a member of this workspace' USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER reminders_guard BEFORE INSERT OR UPDATE ON reminders
  FOR EACH ROW EXECUTE FUNCTION reminders_guard();

GRANT SELECT, INSERT ON reminders TO ap_app;
GRANT UPDATE (due_on, note, kind, assignee_id, snoozed_until, done_at) ON reminders TO ap_app;
GRANT SELECT, DELETE ON reminders TO ap_demo_purger;
GRANT SELECT, DELETE ON reminders TO ap_eraser;
GRANT SELECT ON reminders TO ap_ops_definer;

-- ─── erase_person (0032 with the reminders) ───
-- The function is owned by ap_eraser; replacing it keeps that owner, which needs CREATE on the schema while it happens.
GRANT CREATE ON SCHEMA public TO ap_eraser;
CREATE OR REPLACE FUNCTION erase_person(p_workspace uuid, p_person uuid, p_actor text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_uuid constant text := '^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$';
  v_status text;
  v_group uuid[];
  v_pipeline text[];
  v_candidates uuid[];
  v_items uuid[];
  v_item_refs text[];
  v_proposal_refs text[];
  v_facts uuid[];
  v_receipts jsonb;
  v_counts jsonb := '{}'::jsonb;
  v_n bigint;
  v_offset integer;
BEGIN
  IF p_workspace IS NULL OR p_person IS NULL OR p_actor IS NULL OR char_length(p_actor) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'erase_person needs a workspace, a person and an actor' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF nullif(current_setting('app.workspace_id', true), '') IS DISTINCT FROM p_workspace::text THEN
    RAISE EXCEPTION 'erase_person runs only inside the workspace it erases' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- The ledger's lock first (the same key as the app's appends), then the person: the order every withdrawal also takes.
  PERFORM pg_advisory_xact_lock(hashtext(p_workspace::text));

  SELECT p.status INTO v_status FROM public.people p WHERE p.id = p_person AND p.workspace_id = p_workspace FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_status = 'erased' THEN
    RETURN jsonb_build_object('already_erased', true, 'people', jsonb_build_array(p_person), 'receipts', '[]'::jsonb, 'deleted', '{}'::jsonb);
  END IF;
  SELECT w.clock_offset_days INTO v_offset FROM public.workspaces w WHERE w.id = p_workspace;

  -- The person and everyone merged into them, followed through chains of applied merges (as the Timeline does).
  WITH RECURSIVE joined(id) AS (
    SELECT p_person
    UNION
    SELECT m.merged_person_id FROM public.merges m JOIN joined j ON m.survivor_person_id = j.id
    WHERE m.workspace_id = p_workspace AND m.status = 'applied'
  )
  SELECT array_agg(j.id ORDER BY j.id) INTO v_group FROM joined j;
  PERFORM 1 FROM public.people p WHERE p.workspace_id = p_workspace AND p.id = ANY(v_group) FOR UPDATE;

  PERFORM set_config('ap.erase_workspace', p_workspace::text, true);

  -- Identity_Resolver ids of the group (facts kind identity_person), so the proposals naming them can go too.
  SELECT coalesce(array_agg(DISTINCT f.value->>'id') FILTER (WHERE f.value->>'id' IS NOT NULL), '{}') INTO v_pipeline
  FROM public.facts f WHERE f.workspace_id = p_workspace AND f.kind = 'identity_person' AND f.person_id = ANY(v_group);

  -- Source items the group refers to: through interactions, fact source refs and identity records (pipeline ids are the uuid
  -- without dashes).
  SELECT coalesce(array_agg(DISTINCT s.x), '{}') INTO v_candidates FROM (
    SELECT i.source_item_id AS x FROM public.interactions i
    WHERE i.workspace_id = p_workspace AND i.person_id = ANY(v_group) AND i.source_item_id IS NOT NULL
    UNION
    SELECT CASE WHEN lower(f.source_ref) ~ v_uuid THEN f.source_ref::uuid END FROM public.facts f
    WHERE f.workspace_id = p_workspace AND f.person_id = ANY(v_group) AND f.source_ref IS NOT NULL
    UNION
    SELECT CASE WHEN lower(e.v) ~ v_uuid THEN e.v::uuid END
    FROM public.facts f CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(f.value->'sourceItemIds') = 'array' THEN f.value->'sourceItemIds' ELSE '[]'::jsonb END) AS e(v)
    WHERE f.workspace_id = p_workspace AND f.kind = 'identity_person' AND f.person_id = ANY(v_group)
  ) s WHERE s.x IS NOT NULL;

  -- Kept when anyone else refers to them.
  SELECT coalesce(array_agg(c.id), '{}') INTO v_items FROM unnest(v_candidates) AS c(id)
  WHERE EXISTS (SELECT 1 FROM public.source_items si WHERE si.workspace_id = p_workspace AND si.id = c.id)
    AND NOT EXISTS (SELECT 1 FROM public.interactions i WHERE i.workspace_id = p_workspace AND i.source_item_id = c.id AND i.person_id <> ALL(v_group))
    AND NOT EXISTS (SELECT 1 FROM public.facts f WHERE f.workspace_id = p_workspace AND f.person_id IS NOT NULL AND f.person_id <> ALL(v_group)
                    AND f.source_ref IN (c.id::text, replace(c.id::text, '-', '')))
    AND NOT EXISTS (SELECT 1 FROM public.facts f WHERE f.workspace_id = p_workspace AND f.kind = 'identity_person' AND f.person_id IS NOT NULL
                    AND f.person_id <> ALL(v_group) AND jsonb_typeof(f.value->'sourceItemIds') = 'array'
                    AND (f.value->'sourceItemIds' ? c.id::text OR f.value->'sourceItemIds' ? replace(c.id::text, '-', '')));
  SELECT coalesce(array_agg(r.x), '{}') INTO v_item_refs FROM unnest(v_items) AS u(id) CROSS JOIN LATERAL (VALUES (u.id::text), (replace(u.id::text, '-', ''))) AS r(x);

  SELECT coalesce(array_agg(f.value->>'id') FILTER (WHERE f.value->>'id' IS NOT NULL), '{}') INTO v_proposal_refs FROM public.facts f
  WHERE f.workspace_id = p_workspace AND f.kind = 'identity_proposal' AND jsonb_typeof(f.value->'personIds') = 'array' AND f.value->'personIds' ?| v_pipeline;

  SELECT coalesce(array_agg(f.id), '{}') INTO v_facts FROM public.facts f
  WHERE f.workspace_id = p_workspace AND (
    f.person_id = ANY(v_group)
    OR (f.kind = 'identity_proposal' AND jsonb_typeof(f.value->'personIds') = 'array' AND f.value->'personIds' ?| v_pipeline)
    OR (f.person_id IS NULL AND f.source_ref = ANY(v_item_refs))
  );

  DELETE FROM public.review_items ri WHERE ri.workspace_id = p_workspace AND (
    ri.fact_id = ANY(v_facts) OR ri.source_ref = ANY(v_item_refs) OR (ri.reason = 'possible_duplicate' AND ri.source_ref = ANY(v_proposal_refs)));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('review_items', v_n);

  DELETE FROM public.facts f WHERE f.workspace_id = p_workspace AND f.id = ANY(v_facts);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('facts', v_n);

  DELETE FROM public.identities x WHERE x.workspace_id = p_workspace AND x.person_id = ANY(v_group);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('identities', v_n);

  DELETE FROM public.captures x WHERE x.workspace_id = p_workspace AND x.person_id = ANY(v_group);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('captures', v_n);

  DELETE FROM public.drafts x WHERE x.workspace_id = p_workspace AND x.person_id = ANY(v_group);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('drafts', v_n);

  DELETE FROM public.next_actions x WHERE x.workspace_id = p_workspace AND x.person_id = ANY(v_group);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('next_actions', v_n);

  -- 0037: the user's reminders about them (their notes are free text about the person), open or done.
  DELETE FROM public.reminders x WHERE x.workspace_id = p_workspace AND x.person_id = ANY(v_group);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('reminders', v_n);

  DELETE FROM public.opportunity_stage_history h WHERE h.workspace_id = p_workspace
    AND h.opportunity_id IN (SELECT o.id FROM public.opportunities o WHERE o.workspace_id = p_workspace AND o.person_id = ANY(v_group));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('opportunity_stage_history', v_n);

  DELETE FROM public.opportunities x WHERE x.workspace_id = p_workspace AND x.person_id = ANY(v_group);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('opportunities', v_n);

  DELETE FROM public.interactions x WHERE x.workspace_id = p_workspace AND x.person_id = ANY(v_group);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('interactions', v_n);

  DELETE FROM public.source_items x WHERE x.workspace_id = p_workspace AND x.id = ANY(v_items);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('source_items', v_n);

  DELETE FROM public.merges x WHERE x.workspace_id = p_workspace AND (x.survivor_person_id = ANY(v_group) OR x.merged_person_id = ANY(v_group));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('merges', v_n);

  UPDATE public.people x SET display_name = '[erased]', title = NULL, organisation_id = NULL, status = 'erased'
  WHERE x.workspace_id = p_workspace AND x.id = ANY(v_group);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('people', v_n);

  UPDATE public.consent_receipts r SET guardian = NULL, field_salts = NULL
  WHERE r.workspace_id = p_workspace AND r.person_id = ANY(v_group) AND (r.guardian IS NOT NULL OR r.field_salts IS NOT NULL);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('receipts_redacted', v_n);

  -- 0032: the guardian's contact and name on the person's Guardian_Requests are personal data: the contact and its salt go
  -- (the salted hash stays, as on receipts), the name goes, and a request still waiting can no longer be confirmed.
  UPDATE public.guardian_requests g
  SET guardian_contact = NULL, guardian_contact_salt = NULL, guardian_name = NULL,
      status = CASE WHEN g.status = 'pending' THEN 'expired' ELSE g.status END
  WHERE g.workspace_id = p_workspace AND g.person_id = ANY(v_group)
    AND (g.guardian_contact IS NOT NULL OR g.guardian_contact_salt IS NOT NULL OR g.guardian_name IS NOT NULL OR g.status = 'pending');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('guardian_requests_redacted', v_n);

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'payload_digest', encode(r.payload_digest, 'hex')) ORDER BY r.captured_at, r.id), '[]'::jsonb)
  INTO v_receipts FROM public.consent_receipts r WHERE r.workspace_id = p_workspace AND r.person_id = ANY(v_group);

  -- One masked row: ids, statuses and counts only, never a name, contact or text (CR1-R3.3).
  INSERT INTO public.audit_log (workspace_id, created_at, actor, action, entity, entity_id, before, after)
  VALUES (p_workspace, now() + make_interval(days => coalesce(v_offset, 0)), p_actor, 'person.erase', 'person', p_person::text,
          jsonb_build_object('status', v_status, 'people', to_jsonb(v_group)),
          jsonb_build_object('status', 'erased', 'deleted', v_counts, 'receipts', jsonb_array_length(v_receipts)));

  PERFORM set_config('ap.erase_workspace', '', true);
  RETURN jsonb_build_object('already_erased', false, 'people', to_jsonb(v_group), 'receipts', v_receipts, 'deleted', v_counts);
END
$$;

REVOKE CREATE ON SCHEMA public FROM ap_eraser;

-- ─── Storage per workspace (0036 with reminders) ───
-- Owned by ap_ops_definer; replacing it keeps that owner, which needs CREATE on the schema while it happens.
-- tests/unit/ops-functions-pg.test.ts checks the list against the catalog.
GRANT CREATE ON SCHEMA public TO ap_ops_definer;
CREATE OR REPLACE FUNCTION ops_storage_bytes()
RETURNS TABLE (workspace_id uuid, bytes bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_tables text[] := ARRAY[
    'reminders',
    'plan_requests', 'workspace_charges', 'workspace_plans', 'usage_counters',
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
REVOKE CREATE ON SCHEMA public FROM ap_ops_definer;

-- ─── Demo purge (0036 with reminders first) ───
GRANT CREATE ON SCHEMA public TO ap_demo_purger;
CREATE OR REPLACE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
    'reminders',
    'plan_requests', 'workspace_charges', 'workspace_plans', 'usage_counters',
    'guardian_requests', 'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'erasure_requests', 'consent_receipts', 'captures',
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

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010 and later) so the append-only check sees the guard in this file: the
-- erasure, purge and storage functions name the append-only tables. Behaviour is unchanged.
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
