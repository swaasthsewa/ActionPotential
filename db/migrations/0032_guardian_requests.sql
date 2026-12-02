-- 0032: college fairs, minors and Guardian_Requests (CR-01 task 44.1, original task 42.2; CR1-R46.1, CR1-R2.3, AC-R12.9,
-- AC-R38.2 to AC-R38.9, AC-R25.4, AC-R26.3, PRD 10.3). Forward-only.
--   * guardian_requests: one row per guardian consent request for a person marked as under 18. It holds only what the request
--     needs: the person, the Event, the guardian's phone or email (which the student gives), and the request's own state.
--     The contact is kept as the value (staff hand the link over through their own WhatsApp or mail app, so they need it), as
--     its kind, and as a salted hash with its salt, like a receipt's personal fields (AC-R37.2): erase_person sets the value
--     and the salt to NULL and keeps the hash.
--     The guardian's confirmation (AC-R38.4) records a guardian_link receipt whose `guardian` personal field (name and relation)
--     is kept on the receipt only as a salted hash (AC-R37.2, AC-R37.12). The request keeps the name and relation as given, so
--     the confirmation and the person page can say who agreed; erase_person sets the name to NULL.
--     created_at and expires_at are written by the App from the workspace Clock (a demo copy's clock offset applies), and the
--     link is valid for 14 days: expires_at = created_at + 14 days. status moves only pending -> confirmed (with confirmed_at
--     and the receipt the guardian's confirmation created) or pending -> expired (an expired link that was opened, or an
--     erasure); guardian_request_guard refuses every other change. At most one request per person is pending.
--     The link's token is stored only as its SHA-256 hash, in public_tokens (kind 'guardian', target_id = the request id), and
--     found through resolve_public_token (AC-R25.4). That token row has no expires_at: the request row holds the expiry, so the
--     guardian page can say why a link no longer works and mark the request expired (AC-R38.9). The App sends nothing.
--     Tenant table: workspace_id, forced RLS, the workspace policy. ap_app may read and insert, and update only status,
--     confirmed_at, receipt_id and the guardian's name and relation. Audit rows are written by the App in the same transaction (CR1-R3).
--   * captures.adult: the answer to "Are you 18 or older?" in Expo Mode at a college fair (NULL elsewhere, AC-R38.6), and
--     captures.guardian_contact: the guardian's phone or email staff may type for a minor. The capture job moves the contact to
--     the person's Guardian_Request and sets it to NULL here.
--   * erase_person (0025) is replaced: it also redacts the person's Guardian_Requests (the contact, its salt and the guardian's
--     name) and ends a pending one. ap_eraser gets exactly those columns.
--   * purge_demo_workspace (0031) is replaced: guardian_requests is deleted first (it references people, events and receipts).

SET ROLE ap_migrator;

CREATE TABLE guardian_requests (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  person_id uuid NOT NULL REFERENCES people (id),
  event_id uuid REFERENCES events (id),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  created_by text NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'expired')),
  confirmed_at timestamptz,
  receipt_id uuid REFERENCES consent_receipts (id),
  guardian_name text CHECK (guardian_name IS NULL OR char_length(guardian_name) BETWEEN 1 AND 200),
  guardian_relation text CHECK (guardian_relation IS NULL OR guardian_relation IN ('parent', 'legal_guardian', 'other_family')),
  guardian_contact text CHECK (guardian_contact IS NULL OR char_length(guardian_contact) BETWEEN 3 AND 254),
  guardian_contact_kind text NOT NULL CHECK (guardian_contact_kind IN ('phone', 'email')),
  guardian_contact_hash bytea NOT NULL CHECK (octet_length(guardian_contact_hash) = 32),
  guardian_contact_salt bytea CHECK (guardian_contact_salt IS NULL OR octet_length(guardian_contact_salt) = 16),
  CHECK (expires_at = created_at + interval '14 days'),
  CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL)),
  CHECK ((confirmed_at IS NULL) = (receipt_id IS NULL)),
  CHECK ((status = 'confirmed') = (guardian_relation IS NOT NULL)),
  CHECK (guardian_name IS NULL OR status = 'confirmed'),
  CHECK (confirmed_at IS NULL OR (confirmed_at >= created_at AND confirmed_at < expires_at)),
  -- The value and its salt go together (erase_person).
  CHECK ((guardian_contact IS NULL) = (guardian_contact_salt IS NULL))
);
ALTER TABLE guardian_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE guardian_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY guardian_requests_workspace_isolation ON guardian_requests
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE INDEX guardian_requests_person_idx ON guardian_requests (workspace_id, person_id, created_at DESC);
CREATE UNIQUE INDEX guardian_requests_one_pending_idx ON guardian_requests (workspace_id, person_id) WHERE status = 'pending';

-- Status moves forward only, and a confirmation is written once.
CREATE FUNCTION guardian_request_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'guardian request is %: it cannot become %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status = 'pending' AND NEW.status = 'pending' AND (NEW.confirmed_at IS NOT NULL OR NEW.receipt_id IS NOT NULL) THEN
    RAISE EXCEPTION 'guardian request: a confirmation needs status confirmed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status <> 'pending' AND (NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at OR NEW.receipt_id IS DISTINCT FROM OLD.receipt_id) THEN
    RAISE EXCEPTION 'guardian request: the confirmation is written once' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status <> 'pending' AND NEW.guardian_relation IS DISTINCT FROM OLD.guardian_relation THEN
    RAISE EXCEPTION 'guardian request: the relation is written once' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.guardian_name IS NOT NULL AND NEW.guardian_name IS DISTINCT FROM OLD.guardian_name AND NOT (OLD.status = 'pending' AND NEW.status = 'confirmed') THEN
    RAISE EXCEPTION 'guardian request: the name is written with the confirmation and can only be removed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.guardian_contact IS NOT NULL AND NEW.guardian_contact IS DISTINCT FROM OLD.guardian_contact THEN
    RAISE EXCEPTION 'guardian request: the contact can only be removed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guardian_requests_guard BEFORE UPDATE ON guardian_requests
  FOR EACH ROW EXECUTE FUNCTION guardian_request_guard();

GRANT SELECT, INSERT ON guardian_requests TO ap_app;
GRANT UPDATE (status, confirmed_at, receipt_id, guardian_name, guardian_relation) ON guardian_requests TO ap_app;
GRANT SELECT, DELETE ON guardian_requests TO ap_demo_purger;
GRANT SELECT, UPDATE (guardian_contact, guardian_contact_salt, guardian_name, status) ON guardian_requests TO ap_eraser;

ALTER TABLE captures ADD COLUMN adult boolean;
ALTER TABLE captures ADD COLUMN guardian_contact text CHECK (guardian_contact IS NULL OR char_length(guardian_contact) BETWEEN 3 AND 254);
-- A guardian's contact is typed only for a minor.
ALTER TABLE captures ADD CONSTRAINT captures_guardian_contact_minor CHECK (guardian_contact IS NULL OR adult = false);

-- ─── erase_person (0025 with the guardian requests) ───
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

-- ─── Demo purge (0031 with guardian_requests first) ───
GRANT CREATE ON SCHEMA public TO ap_demo_purger;
CREATE OR REPLACE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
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

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010, 0017, 0022, 0025, 0026, 0028 and 0031) so the H3 append-only check sees
-- the guard in this file: this file names the append-only tables. Behaviour is unchanged.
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
