-- 0041: the guardian draft's hand-over contact and the booth handshake tokens (CR-02 tasks W2-F3 and W2-F4; CR2-R25.1,
-- CR2-R25.2, CR2-R23.2, CR2-R23.3, CR2-P5, CR2-P6; decision D4 = A; design "Guardian draft" and "Handshake QR"). Forward-only.
--   * guardian_requests.handover_channel and guardian_requests.handover_value_enc: when a guardian confirms, the App stores
--     the guardian's own contact (the one the student gave on the form, 0032) sealed with AES-256-GCM under a key derived
--     (HKDF-SHA-256) from CONSENT_MASTER_KEY and the workspace id, bound to the request id, so the admissions_updates draft
--     and its hand-over are addressed to the guardian and never to the minor (src/modules/guardian/handover.ts). The channel
--     follows the contact's kind (a phone is WhatsApp, an email is email). Both are written once, with the confirmation, and
--     can then only be removed (erase_person). ap_app may write them; ap_eraser may clear them. The minor's own contact is
--     never stored anywhere (CR2-P5).
--   * capture_handshake_tokens (tenant table): the handshake QR's token for one Expo Mode capture (32 random bytes, stored as
--     the SHA-256 hash only). It is valid for 30 minutes from created_at and for one use (used_at). The capture must be in the
--     token's own workspace (capture_handshake_tokens_guard, which runs as the caller, so forced RLS applies to its read);
--     used_at is written once. Deleting a capture deletes its tokens (erase_person and the demo purge delete captures).
--     ap_app may read, insert and set used_at; no DELETE.
--   * resolve_capture_handshake(token_hash): the narrow definer lookup of a token before the workspace is known, owned and
--     granted like resolve_public_token (owner ap_definer, EXECUTE to ap_app only). Only an unused, unexpired token resolves,
--     and only to its workspace id, capture id and the capture's event id; nothing about the person.
--   * erase_person (0037) is replaced: it also clears the hand-over contact of the person's Guardian_Requests.
--   * purge_demo_workspace and ops_storage_bytes are not replaced here: 0044 restates them last, and Z0 adds
--     capture_handshake_tokens to its two lists (before captures). ap_demo_purger and ap_ops_definer get their grants here.

SET ROLE ap_migrator;

-- ─── The guardian's hand-over contact ───
ALTER TABLE guardian_requests
  ADD COLUMN handover_channel text CHECK (handover_channel IS NULL OR handover_channel IN ('whatsapp', 'email')),
  ADD COLUMN handover_value_enc text CHECK (handover_value_enc IS NULL OR (char_length(handover_value_enc) BETWEEN 10 AND 2000 AND handover_value_enc LIKE 'v1.%'));
ALTER TABLE guardian_requests ADD CONSTRAINT guardian_requests_handover_pair CHECK ((handover_channel IS NULL) = (handover_value_enc IS NULL));
ALTER TABLE guardian_requests ADD CONSTRAINT guardian_requests_handover_confirmed CHECK (handover_channel IS NULL OR status = 'confirmed');
-- The channel is the one the guardian's own contact gives: WhatsApp for a phone, email for an email.
ALTER TABLE guardian_requests ADD CONSTRAINT guardian_requests_handover_kind CHECK (
  handover_channel IS NULL OR handover_channel = CASE guardian_contact_kind WHEN 'email' THEN 'email' ELSE 'whatsapp' END
);

-- 0032's guard, plus: the hand-over contact is written with the confirmation and can then only be removed.
CREATE OR REPLACE FUNCTION guardian_request_guard() RETURNS trigger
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
  IF NEW.handover_value_enc IS NOT NULL AND (NEW.handover_value_enc IS DISTINCT FROM OLD.handover_value_enc OR NEW.handover_channel IS DISTINCT FROM OLD.handover_channel)
     AND NOT (OLD.status = 'pending' AND NEW.status = 'confirmed') THEN
    RAISE EXCEPTION 'guardian request: the hand-over contact is written with the confirmation and can only be removed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

GRANT UPDATE (handover_channel, handover_value_enc) ON guardian_requests TO ap_app;
GRANT UPDATE (handover_channel, handover_value_enc) ON guardian_requests TO ap_eraser;

-- ─── Handshake tokens ───
CREATE TABLE capture_handshake_tokens (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  capture_id uuid NOT NULL REFERENCES captures (id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
  used_at timestamptz,
  CHECK (expires_at = created_at + interval '30 minutes'),
  CHECK (used_at IS NULL OR used_at >= created_at)
);
ALTER TABLE capture_handshake_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE capture_handshake_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY capture_handshake_tokens_workspace_isolation ON capture_handshake_tokens
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE INDEX capture_handshake_tokens_capture_idx ON capture_handshake_tokens (workspace_id, capture_id);

CREATE FUNCTION capture_handshake_tokens_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM public.captures c WHERE c.id = NEW.capture_id AND c.workspace_id = NEW.workspace_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'handshake token: the capture is not in this workspace' USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.used_at IS NOT NULL THEN
      RAISE EXCEPTION 'handshake token: a new token is unused' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSIF OLD.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'handshake token: it was used and cannot change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER capture_handshake_tokens_guard BEFORE INSERT OR UPDATE ON capture_handshake_tokens
  FOR EACH ROW EXECUTE FUNCTION capture_handshake_tokens_guard();

GRANT SELECT, INSERT ON capture_handshake_tokens TO ap_app;
GRANT UPDATE (used_at) ON capture_handshake_tokens TO ap_app;
GRANT SELECT ON capture_handshake_tokens TO ap_definer;
GRANT SELECT (id, workspace_id, event_id) ON captures TO ap_definer;
GRANT SELECT, DELETE ON capture_handshake_tokens TO ap_demo_purger;
GRANT SELECT ON capture_handshake_tokens TO ap_ops_definer;

-- The token hash in; the workspace, the capture and its event out, for an unused token before its expiry only.
CREATE FUNCTION resolve_capture_handshake(p_token_hash bytea)
RETURNS TABLE (workspace_id uuid, capture_id uuid, event_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT t.workspace_id, t.capture_id, c.event_id
  FROM public.capture_handshake_tokens t
  JOIN public.captures c ON c.id = t.capture_id AND c.workspace_id = t.workspace_id
  WHERE t.token_hash = p_token_hash
    AND t.used_at IS NULL
    AND t.expires_at > now()
$$;
-- The new owner needs CREATE on the schema for the duration of the ownership change.
GRANT CREATE ON SCHEMA public TO ap_definer;
ALTER FUNCTION resolve_capture_handshake(bytea) OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;
REVOKE ALL ON FUNCTION resolve_capture_handshake(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_capture_handshake(bytea) TO ap_app;

-- ─── erase_person (0037 with the guardian's hand-over contact) ───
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

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010 and later) so the append-only check sees the guard in this file: the
-- erasure function names the append-only tables. Behaviour is unchanged.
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
