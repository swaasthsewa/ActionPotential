-- 0045: workspace locks, 64-bit ledger lock keys and job priority (CR-02 tasks W3-L6, W3-L2, W3-L1 and W3-L8; CR2-R40.1,
-- CR2-P11, CR2-R36.1, CR2-R36.2, CR2-R42.2; CR1-R50.4 CR-S10, CR1-R50.7 CR-D07, CR1-R50.8 CR-D08). Forward-only.
--   * workspaces_locked_columns (BEFORE INSERT OR UPDATE, runs as the caller). ap_app holds UPDATE on the whole workspaces row
--     (0001), so before this migration it could change its own sandbox flag, signing key and clock. Now:
--       - signing_key_id changes only inside rotate_signing_key(), whose statements run as its owner ap_key_rotator;
--       - clock_offset_days changes only as ap_app or a role that is a member of it (the Web process's login is), while the
--         transaction-local setting app.demo_action is 'demo_clock' (set only by setDemoClockOffset,
--         src/modules/demo/clock-pg.ts), only on a live demo copy, and only to 0 to 120 days (CR2-P11);
--       - sandbox and live_since keep the 0040 guard (workspaces_live_guard: only ops_set_live, as ap_ops_definer);
--       - a new row made by any role but a superuser starts in Sandbox_Mode with clock_offset_days 0, so an INSERT cannot skip
--         ops_set_live or the demo action. Sign-up (auth_create_account) and demo copies already insert exactly that.
--     A superuser (the migrator's login, test fixtures) is not refused, so a database owner can still repair a row by hand. Every
--     other column (name, grievance contact, settings, the morning brief's brief_* columns of 0047) stays writable as before.
--     A refusal raises insufficient_privilege (42501) with fixed words.
--   * rotate_signing_key(workspace, member): the audited path for signing_key_id (CR2-R42.2, original task 57). SECURITY DEFINER,
--     owned by ap_key_rotator (NOLOGIN, NOBYPASSRLS: it sees only the workspace named by app.workspace_id, which must be the one
--     rotated). Only a current owner member may rotate. It takes the ledger lock, so no receipt or checkpoint is signed while the
--     key id changes, sets a new key id (k<UTC date>-<8 hex>), writes one audit_log row (the key ids only: they are labels, not
--     secrets) and returns the old and the new id. Keys are derived from CONSENT_MASTER_KEY and the key id (src/platform/keys), so
--     nothing secret is stored and every earlier key id still derives its public key: receipts and checkpoints keep their own
--     key_id and stay verifiable.
--   * The ledger lock moves from hashtext (32-bit) to hashtextextended('ledger:' || workspace, 0) (64-bit, with a prefix so it
--     cannot meet another lock family's key). erase_person is restated from 0041 with only that line changed; the app's appends,
--     checkpoints and erasure requests take the same key through ledgerLock() in src/platform/keys. During a deploy, old code
--     still on hashtext does not exclude new code: run the migration and restart the processes together.
--   * jobs.priority (0 = most urgent, default 100): claim_job hands out the most urgent due job first, then the oldest. enqueue()
--     sets it per queue (src/platform/jobs). jobs.steps: results of a staged job's finished steps (W3-L1), so a retry neither
--     calls the AI again nor writes twice; cleared when the job is done or failed. claim_job is restated from 0006 with the new
--     order (same signature, so CREATE OR REPLACE keeps its owner ap_definer and its grants).

-- ─── ap_key_rotator (made by the migrating login, as 0025 makes ap_eraser) ───

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ap_key_rotator') THEN
    CREATE ROLE ap_key_rotator NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;
GRANT ap_key_rotator TO ap_migrator;
GRANT USAGE ON SCHEMA public TO ap_key_rotator;

SET ROLE ap_migrator;

GRANT SELECT, UPDATE (signing_key_id) ON workspaces TO ap_key_rotator;
GRANT SELECT ON members TO ap_key_rotator;
GRANT INSERT ON audit_log TO ap_key_rotator;
GRANT EXECUTE ON FUNCTION uuid_v7() TO ap_key_rotator;

-- ─── workspaces: the locked columns ───

CREATE FUNCTION workspaces_locked_columns() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_super boolean := EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = current_user AND r.rolsuper);
BEGIN
  IF v_super THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT NEW.sandbox OR NEW.clock_offset_days <> 0 THEN
      RAISE EXCEPTION 'a new workspace starts in sandbox mode with no clock offset' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.signing_key_id IS DISTINCT FROM OLD.signing_key_id AND current_user <> 'ap_key_rotator' THEN
    RAISE EXCEPTION 'signing_key_id changes only through rotate_signing_key' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.clock_offset_days IS DISTINCT FROM OLD.clock_offset_days AND NOT (
       pg_has_role(current_user, 'ap_app', 'MEMBER')
       AND current_setting('app.demo_action', true) = 'demo_clock'
       AND OLD.demo_expires_at IS NOT NULL AND OLD.demo_expires_at > now()
       AND NEW.clock_offset_days BETWEEN 0 AND 120) THEN
    RAISE EXCEPTION 'clock_offset_days changes only through the demo clock of a live demo copy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER workspaces_locked_columns BEFORE INSERT OR UPDATE ON workspaces
  FOR EACH ROW EXECUTE FUNCTION workspaces_locked_columns();

-- ─── rotate_signing_key ───

CREATE FUNCTION rotate_signing_key(p_workspace uuid, p_member uuid) RETURNS TABLE (before_key_id text, key_id text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_old text;
  v_new text;
  v_offset integer;
BEGIN
  IF p_workspace IS NULL OR p_member IS NULL THEN
    RAISE EXCEPTION 'rotate_signing_key needs a workspace and a member' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF nullif(current_setting('app.workspace_id', true), '') IS DISTINCT FROM p_workspace::text THEN
    RAISE EXCEPTION 'rotate_signing_key runs only inside the workspace it rotates' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.members m
    WHERE m.id = p_member AND m.workspace_id = p_workspace AND m.role = 'owner' AND m.removed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'only an owner of the workspace can rotate its signing key' USING ERRCODE = 'insufficient_privilege', HINT = 'not_owner';
  END IF;
  -- The ledger's lock, as every append and checkpoint takes it: nothing is signed while the key id changes.
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger:' || p_workspace::text, 0));
  SELECT w.signing_key_id, w.clock_offset_days INTO v_old, v_offset FROM public.workspaces w WHERE w.id = p_workspace FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no such workspace' USING ERRCODE = 'no_data_found', HINT = 'no_workspace';
  END IF;
  LOOP
    v_new := 'k' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') || '-' || substr(md5(gen_random_uuid()::text), 1, 8);
    EXIT WHEN v_new IS DISTINCT FROM v_old;
  END LOOP;
  UPDATE public.workspaces w SET signing_key_id = v_new WHERE w.id = p_workspace;
  INSERT INTO public.audit_log (workspace_id, created_at, actor, action, entity, entity_id, before, after)
  VALUES (p_workspace, now() + make_interval(days => coalesce(v_offset, 0)), p_member::text, 'workspace.signing_key_rotate', 'workspace',
          p_workspace::text, jsonb_build_object('signing_key_id', v_old), jsonb_build_object('signing_key_id', v_new));
  RETURN QUERY SELECT v_old, v_new;
END
$$;

GRANT CREATE ON SCHEMA public TO ap_key_rotator;
ALTER FUNCTION rotate_signing_key(uuid, uuid) OWNER TO ap_key_rotator;
REVOKE CREATE ON SCHEMA public FROM ap_key_rotator;
REVOKE ALL ON FUNCTION rotate_signing_key(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rotate_signing_key(uuid, uuid) TO ap_app;

-- ─── erase_person (0041 with the 64-bit ledger lock) ───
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
  -- The ledger's lock first (the same key as the app's appends, 0045), then the person: the order every withdrawal also takes.
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger:' || p_workspace::text, 0));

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
  -- 0041: the sealed hand-over contact and its channel go too, so no draft can be handed over to the guardian any more.
  UPDATE public.guardian_requests g
  SET guardian_contact = NULL, guardian_contact_salt = NULL, guardian_name = NULL, handover_channel = NULL, handover_value_enc = NULL,
      status = CASE WHEN g.status = 'pending' THEN 'expired' ELSE g.status END
  WHERE g.workspace_id = p_workspace AND g.person_id = ANY(v_group)
    AND (g.guardian_contact IS NOT NULL OR g.guardian_contact_salt IS NOT NULL OR g.guardian_name IS NOT NULL OR g.handover_value_enc IS NOT NULL OR g.status = 'pending');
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

-- ─── jobs: priority, staged steps and claim order ───

ALTER TABLE jobs ADD COLUMN priority smallint NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 1000);
ALTER TABLE jobs ADD COLUMN steps jsonb CHECK (steps IS NULL OR jsonb_typeof(steps) = 'object');
CREATE INDEX jobs_claim_priority_idx ON jobs (priority, run_after, id) WHERE status = 'queued';

-- A finished job keeps no step results: they can hold what an AI call read from a card or a chat.
CREATE FUNCTION jobs_clear_steps() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.status IN ('done', 'failed') THEN
    NEW.steps := NULL;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER jobs_clear_steps BEFORE UPDATE ON jobs
  FOR EACH ROW EXECUTE FUNCTION jobs_clear_steps();

-- 0006's claim_job with one change: the most urgent priority first, then the oldest due time. Same signature and result
-- columns, so the owner (ap_definer) and the EXECUTE grant to ap_app stay.
GRANT CREATE ON SCHEMA public TO ap_definer;
CREATE OR REPLACE FUNCTION claim_job(p_max_attempts integer DEFAULT 5, p_lease_seconds integer DEFAULT 300)
RETURNS TABLE (id uuid, workspace_id uuid, queue text, payload jsonb, idempotency_key text, attempts integer, lease_token uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH exhausted AS (
    UPDATE public.jobs x
    SET status = 'failed', last_error = 'worker lease expired after ' || x.attempts || ' attempts'
    WHERE x.status = 'running' AND x.locked_until < now() AND x.attempts >= p_max_attempts
    RETURNING x.id
  )
  UPDATE public.jobs j
  SET status = 'running', attempts = j.attempts + 1, lease_token = gen_random_uuid(),
      locked_until = now() + make_interval(secs => greatest(p_lease_seconds, 1))
  WHERE j.id = (
    SELECT c.id FROM public.jobs c
    WHERE (c.status = 'queued' AND c.run_after <= now())
       OR (c.status = 'running' AND coalesce(c.locked_until, '-infinity'::timestamptz) < now() AND c.attempts < p_max_attempts)
    ORDER BY c.priority, c.run_after, c.id
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  RETURNING j.id, j.workspace_id, j.queue, j.payload, j.idempotency_key, j.attempts, j.lease_token
$$;
REVOKE CREATE ON SCHEMA public FROM ap_definer;

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0041) so the append-only check sees the guard in this file: the erasure
-- function and rotate_signing_key name the append-only tables. Behaviour is unchanged.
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
