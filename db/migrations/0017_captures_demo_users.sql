-- 0017: Expo_Mode Captures (tasks 21.2 to 21.5) and Demo_Persona users (task 25.2). Forward-only.
-- captures: one row per card photo taken at a booth. client_capture_id is generated in the browser, so a retried sync is
-- the same row (AC-R3.5, AC-P7). The photo is kept as bytea (10 MB cap, AC-R29.2) until the Worker has read it; the after-sync
-- job then sets image to NULL, so no card image outlives its processing (AC-R29.5a).
-- demo_create_user: a Demo_Persona has a users row so a normal session can resolve it. It has no password (the hash cannot be
-- parsed, so sign-in by password always fails), its email is a reserved @demo.test address, and it may only be made for a
-- workspace that is a live Demo_Copy. purge_demo_workspace is replaced to also remove captures and the copy's users and sessions.

SET ROLE ap_migrator;

CREATE TABLE captures (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  event_id uuid NOT NULL REFERENCES events (id),
  client_capture_id text NOT NULL CHECK (char_length(client_capture_id) BETWEEN 8 AND 64),
  captured_by uuid REFERENCES members (id),
  captured_at timestamptz NOT NULL,
  tag text NOT NULL CHECK (tag IN ('hot', 'warm', 'cold')),
  agreement text NOT NULL CHECK (agreement IN ('card_given', 'staff_verbal', 'not_asked')),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  image bytea CHECK (image IS NULL OR octet_length(image) <= 10485760),
  image_type text CHECK (image_type IS NULL OR image_type IN ('jpeg', 'png')),
  status text NOT NULL DEFAULT 'synced' CHECK (status IN ('synced', 'done', 'unreadable', 'not_a_card', 'failed')),
  fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  simulated boolean NOT NULL DEFAULT false,
  person_id uuid REFERENCES people (id),
  UNIQUE (workspace_id, client_capture_id)
);
ALTER TABLE captures ENABLE ROW LEVEL SECURITY;
ALTER TABLE captures FORCE ROW LEVEL SECURITY;
CREATE POLICY captures_workspace_isolation ON captures
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE INDEX captures_event_idx ON captures (workspace_id, event_id, captured_at);
GRANT SELECT, INSERT, UPDATE ON captures TO ap_app;

CREATE FUNCTION demo_create_user(p_user_id uuid, p_email text, p_workspace_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_email !~ '^[a-z0-9-]+@demo\.test$' THEN
    RAISE EXCEPTION 'demo users have a @demo.test address' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM public.workspaces w WHERE w.id = p_workspace_id AND w.demo_expires_at IS NOT NULL AND w.demo_expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'workspace is not a live demo copy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- '!' is not a parsable password hash, so verifyPassword always returns false for this user.
  INSERT INTO public.users (id, email, password_hash, home_workspace_id) VALUES (p_user_id, p_email, '!', p_workspace_id);
END
$$;
GRANT CREATE ON SCHEMA public TO ap_definer;
ALTER FUNCTION demo_create_user(uuid, text, uuid) OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;
REVOKE ALL ON FUNCTION demo_create_user(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION demo_create_user(uuid, text, uuid) TO ap_web_login;

-- The function is owned by ap_demo_purger; replacing it keeps that owner, which needs CREATE on the schema while it happens.
GRANT CREATE ON SCHEMA public TO ap_demo_purger;
CREATE OR REPLACE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
    'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'consent_receipts', 'captures',
    'interactions', 'opportunities', 'next_actions', 'drafts', 'merges', 'facts', 'identities',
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

GRANT SELECT, DELETE ON captures, users, sessions TO ap_demo_purger;

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010) so the H3 append-only check sees the guard in this file: the purge
-- above names the append-only tables. Their behaviour is unchanged.
CREATE OR REPLACE TRIGGER cr_append_only_rows BEFORE UPDATE OR DELETE ON consent_receipts
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER ce_append_only_rows BEFORE UPDATE OR DELETE ON consent_events
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER ledger_checkpoints_no_update_delete BEFORE UPDATE OR DELETE ON ledger_checkpoints
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

RESET ROLE;
