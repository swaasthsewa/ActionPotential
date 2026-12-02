-- 0025: Ledger_Checkpoint uniqueness and the erasure function (original tasks 33.1 and 35.1; AC-R12.8, AC-R26.1b, AC-R26.3,
-- AC-R40.4, AC-R40.5, CR1-R40.1, CR1-R42.1). Forward-only.
--
-- ledger_checkpoints (0003) already has its columns, forced RLS and the no-update, no-delete and no-truncate triggers. A head is
-- signed once, so (workspace_id, seq) is unique; the writer holds the ledger lock and skips a head that is already covered.
--
-- erase_person(p_workspace, p_person, p_actor) is SECURITY DEFINER and owned by ap_eraser, a NOLOGIN role WITHOUT BYPASSRLS: the
-- function refuses unless the caller's app.workspace_id is p_workspace, and forced RLS then scopes every statement it runs to
-- that workspace as well. ap_eraser holds only the grants listed below.
-- Append-only rule (PRD 4.2.2, "erasure is the only exception"): reject_mutation() gains one branch. While erase_person runs, the
-- current user is ap_eraser and the transaction-local flag ap.erase_workspace names the workspace (set only inside the
-- function, cleared before it returns). Only then may
--   * a consent_receipts UPDATE pass that sets guardian and field_salts to NULL and changes no other column (field_hashes,
--     payload_digest, key_id and signature are kept, so the receipt and the chain still verify; ap_eraser can update no other
--     column of the table either), and
--   * an opportunity_stage_history row DELETE pass (rows of the erased person's opportunities, which are deleted).
-- consent_events, ledger_checkpoints and audit_log stay closed to every role. TRUNCATE stays rejected. The demo purger branch of
-- 0010 is kept as it was.
--
-- What the function does, for the person and everyone merged into them by an applied merge (the same human):
--   people           kept with status 'erased', display_name '[erased]', no title and no organisation (foreign keys stay valid)
--   consent_receipts guardian and field_salts set to NULL; every other column kept
--   identities, facts (theirs, their identity records, the identity proposals naming them, and pipeline facts read from their
--   own source items), review_items of those facts or items, captures (with their photos), drafts, next_actions,
--   opportunities and their stage history, interactions, merges naming them, and source items no other person refers to:
--                    deleted
--   audit_log        one masked row: ids, counts and statuses only
-- It returns the erased person ids and every receipt id with its payload digest. The app then appends one `erased` Consent_Event
-- per receipt through the ledger, in the same transaction, and writes a new checkpoint (src/modules/erasure). A source item that
-- another person also refers to (a group chat message) is kept unchanged, so the other person's evidence quotes stay verbatim.
-- An already erased person returns already_erased and changes nothing; an unknown person returns NULL.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ap_eraser') THEN
    CREATE ROLE ap_eraser NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

GRANT ap_eraser TO ap_migrator;
GRANT USAGE ON SCHEMA public TO ap_eraser;

SET ROLE ap_migrator;

CREATE UNIQUE INDEX ledger_checkpoints_seq_idx ON ledger_checkpoints (workspace_id, seq);

CREATE OR REPLACE FUNCTION reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_LEVEL = 'ROW' THEN
    IF TG_OP = 'DELETE' AND current_user = 'ap_demo_purger' THEN
      IF OLD.workspace_id::text = nullif(current_setting('ap.demo_purge_workspace', true), '') THEN
        RETURN OLD;
      END IF;
    END IF;
    IF current_user = 'ap_eraser' THEN
      IF OLD.workspace_id::text = nullif(current_setting('ap.erase_workspace', true), '') THEN
        IF TG_TABLE_NAME = 'consent_receipts' AND TG_OP = 'UPDATE' THEN
          IF NEW.guardian IS NULL AND NEW.field_salts IS NULL
             AND (to_jsonb(NEW) - 'guardian' - 'field_salts') = (to_jsonb(OLD) - 'guardian' - 'field_salts') THEN
            RETURN NEW;
          END IF;
        ELSIF TG_TABLE_NAME = 'opportunity_stage_history' AND TG_OP = 'DELETE' THEN
          RETURN OLD;
        END IF;
      END IF;
    END IF;
  END IF;
  RAISE EXCEPTION '% is append-only: % rejected', TG_TABLE_NAME, TG_OP USING ERRCODE = 'integrity_constraint_violation';
END
$$;

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010, 0017 and 0022) so the H3 append-only check sees the guard in this file.
-- The behaviour change itself is the function above.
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

CREATE FUNCTION erase_person(p_workspace uuid, p_person uuid, p_actor text) RETURNS jsonb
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

GRANT SELECT ON workspaces TO ap_eraser;
GRANT SELECT, UPDATE ON people TO ap_eraser;
GRANT SELECT, DELETE ON
  identities, facts, review_items, captures, drafts, next_actions, opportunity_stage_history, opportunities,
  interactions, source_items, merges
  TO ap_eraser;
-- The erasure exception of AC-R26.3: these two columns only, and reject_mutation() lets the UPDATE through only inside erase_person.
GRANT SELECT, UPDATE (guardian, field_salts) ON consent_receipts TO ap_eraser;
GRANT INSERT ON audit_log TO ap_eraser;
GRANT EXECUTE ON FUNCTION uuid_v7() TO ap_eraser;

GRANT CREATE ON SCHEMA public TO ap_eraser;
ALTER FUNCTION erase_person(uuid, uuid, text) OWNER TO ap_eraser;
REVOKE CREATE ON SCHEMA public FROM ap_eraser;
REVOKE ALL ON FUNCTION erase_person(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erase_person(uuid, uuid, text) TO ap_app;

RESET ROLE;
