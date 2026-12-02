-- 0028: member invites and member management for /admin (CR-01 task 52.2, original task 38; CR1-R51.2, CR1-R51.3, AC-R1.4a,
-- AC-R1.4b, AC-R1.5, AC-R25.4). Forward-only.
--   * invites: one row per invite an owner makes for an email and a role. The link's token is stored only as its SHA-256 hash,
--     in public_tokens (kind 'invite', target_id = the invite id), and found through resolve_public_token like every public
--     token (AC-R25.4). That token row has no expires_at: the invite row holds the 7-day expiry, the acceptance and the
--     revocation, so the accept page can say why a link no longer works (AC-R1.5). The App sends nothing (AC-R1.4b).
--     ap_app may insert invites and set only revoked_at and revoked_by; ap_definer sets only accepted_at and accepted_by.
--   * members.removed_at: "Remove" ends a membership without deleting the row, because drafts, imports, receipts, captures,
--     reviews and erasure requests reference members (id) and keep naming who did them. auth_resolve_session is replaced to
--     skip removed members, so a removed member's sessions stop working at once.
--   * members_keep_an_owner (trigger): refuses any UPDATE or DELETE that would leave a workspace without an active owner. It
--     takes a per-workspace advisory lock and then counts the other owners with a fresh snapshot, so two owners who demote each
--     other at the same moment cannot both succeed. Only the demo purge (ap_demo_purger with ap.demo_purge_workspace set to
--     the row's workspace) passes, as with reject_mutation().
--   * invite_create_account(token_hash, password_hash): sign-up from an invite. It creates the account for the invited email
--     with the invited workspace as its home, so no second workspace is made, and joins it with the invited role.
--   * accept_invite(token_hash, user_id): an existing account (signed in with its password) joins. Its email must be the
--     invited one. An account belongs to one workspace for now (users.home_workspace_id, 0011), so an account that is still an
--     active member of its home workspace is refused, and so is any existing account for a demo copy, whose accounts the purge
--     deletes after 24 hours.
--     Both run as ap_definer (a new user has no workspace context yet), lock the invite row, consume it once, write the
--     member.join audit row in the same transaction and return a status word. They are granted to ap_web_login only.
--   * invite_join: their shared step. SECURITY INVOKER, owned by ap_definer, EXECUTE revoked from PUBLIC: only the two
--     definers above (which run as ap_definer) can call it.
--   * member_emails(): the emails of the active members of the workspace in app.workspace_id, for the owner's member list.
--     Granted to ap_app; it reads nothing outside the workspace the transaction already set.
--   * purge_demo_workspace is replaced to delete invites before the members they reference.

SET ROLE ap_migrator;

ALTER TABLE members ADD COLUMN removed_at timestamptz;

CREATE TABLE invites (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  email text NOT NULL CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  role text NOT NULL CHECK (role IN ('owner', 'staff')),
  invited_by uuid NOT NULL REFERENCES members (id),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_by uuid REFERENCES members (id),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES members (id),
  CHECK (expires_at = created_at + interval '7 days'),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL),
  CHECK ((accepted_at IS NULL) = (accepted_by IS NULL)),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
ALTER TABLE invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE invites FORCE ROW LEVEL SECURITY;
CREATE POLICY invites_workspace_isolation ON invites
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE INDEX invites_open_idx ON invites (workspace_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
GRANT SELECT, INSERT ON invites TO ap_app;
GRANT UPDATE (revoked_at, revoked_by) ON invites TO ap_app;
GRANT SELECT, UPDATE (accepted_at, accepted_by) ON invites TO ap_definer;
GRANT UPDATE (role, removed_at) ON members TO ap_definer;
GRANT INSERT ON audit_log TO ap_definer;

-- ─── The last-owner guard ───
CREATE FUNCTION members_keep_an_owner() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_loses_owner boolean;
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'ap_demo_purger'
     AND OLD.workspace_id::text = nullif(current_setting('ap.demo_purge_workspace', true), '') THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE' THEN
    v_loses_owner := OLD.role = 'owner' AND OLD.removed_at IS NULL;
  ELSE
    v_loses_owner := OLD.role = 'owner' AND OLD.removed_at IS NULL
      AND (NEW.role <> 'owner' OR NEW.removed_at IS NOT NULL OR NEW.workspace_id <> OLD.workspace_id);
  END IF;
  IF v_loses_owner THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('members_owner:' || OLD.workspace_id::text, 0));
    PERFORM 1 FROM public.members m
      WHERE m.workspace_id = OLD.workspace_id AND m.role = 'owner' AND m.removed_at IS NULL AND m.id <> OLD.id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a workspace needs at least one owner' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER members_keep_an_owner BEFORE UPDATE OR DELETE ON members
  FOR EACH ROW EXECUTE FUNCTION members_keep_an_owner();

-- ─── Sessions skip removed members (replaced in place: owner ap_definer and the grants of 0011 and 0012 are kept) ───
GRANT CREATE ON SCHEMA public TO ap_definer;

CREATE OR REPLACE FUNCTION auth_resolve_session(p_token_hash text, p_now timestamptz)
RETURNS TABLE (user_id uuid, workspace_id uuid, member_id uuid, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.id, u.home_workspace_id, m.id, m.role
  FROM public.sessions s
  JOIN public.users u ON u.id = s.user_id
  JOIN public.members m ON m.workspace_id = u.home_workspace_id AND m.user_id = u.id
  WHERE s.token_hash = p_token_hash AND s.expires_at > p_now AND m.removed_at IS NULL
$$;

-- ─── Accepting an invite ───
-- Finds and locks the invite behind a token hash and says whether it can still be used: 'open', 'unknown', 'revoked', 'used'
-- or 'expired' (in that order of precedence), with the invite's fields.
CREATE FUNCTION invite_lock(p_token_hash bytea)
RETURNS TABLE (status text, invite_id uuid, workspace_id uuid, email text, role text, demo boolean)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE
  v_ws uuid;
  v_target uuid;
  r record;
BEGIN
  SELECT t.workspace_id, t.target_id INTO v_ws, v_target
  FROM public.public_tokens t WHERE t.token_hash = p_token_hash AND t.kind = 'invite';
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'unknown'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::text, false;
    RETURN;
  END IF;
  SELECT i.id, i.workspace_id, i.email, i.role, i.expires_at, i.accepted_at, i.revoked_at,
         (w.demo_expires_at IS NOT NULL) AS demo
  INTO r
  FROM public.invites i JOIN public.workspaces w ON w.id = i.workspace_id
  WHERE i.id = v_target AND i.workspace_id = v_ws
  FOR UPDATE OF i;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'unknown'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::text, false;
    RETURN;
  END IF;
  RETURN QUERY SELECT
    CASE WHEN r.revoked_at IS NOT NULL THEN 'revoked' WHEN r.accepted_at IS NOT NULL THEN 'used' WHEN r.expires_at <= now() THEN 'expired' ELSE 'open' END,
    r.id, r.workspace_id, r.email, r.role, r.demo;
END
$$;

-- Makes the user an active member with the invited role (a removed member's row comes back), points the account's home at
-- the workspace, consumes the invite and writes one member.join audit row. Returns the member id.
CREATE FUNCTION invite_join(p_invite_id uuid, p_workspace_id uuid, p_user_id uuid, p_role text, p_new_account boolean)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE
  v_member uuid;
  v_offset integer;
BEGIN
  UPDATE public.members m SET role = p_role, removed_at = NULL
  WHERE m.workspace_id = p_workspace_id AND m.user_id = p_user_id
  RETURNING m.id INTO v_member;
  IF NOT FOUND THEN
    INSERT INTO public.members (workspace_id, user_id, role) VALUES (p_workspace_id, p_user_id, p_role) RETURNING id INTO v_member;
  END IF;
  UPDATE public.users u SET home_workspace_id = p_workspace_id WHERE u.id = p_user_id AND u.home_workspace_id <> p_workspace_id;
  UPDATE public.invites i SET accepted_at = now(), accepted_by = v_member WHERE i.id = p_invite_id;
  SELECT w.clock_offset_days INTO v_offset FROM public.workspaces w WHERE w.id = p_workspace_id;
  INSERT INTO public.audit_log (workspace_id, created_at, actor, action, entity, entity_id, before, after)
  VALUES (
    p_workspace_id, now() + make_interval(days => coalesce(v_offset, 0)), v_member::text, 'member.join', 'member', v_member::text, NULL,
    jsonb_build_object('role', p_role, 'inviteId', p_invite_id, 'newAccount', p_new_account)
  );
  RETURN v_member;
END
$$;

CREATE FUNCTION invite_create_account(p_token_hash bytea, p_password_hash text)
RETURNS TABLE (status text, user_id uuid, workspace_id uuid, member_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v record;
  v_user uuid := public.uuid_v7();
  v_member uuid;
BEGIN
  SELECT * INTO v FROM public.invite_lock(p_token_hash);
  IF v.status <> 'open' THEN
    RETURN QUERY SELECT v.status, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  PERFORM 1 FROM public.users u WHERE u.email = v.email;
  IF FOUND THEN
    RETURN QUERY SELECT 'email_taken'::text, NULL::uuid, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  -- A concurrent sign-up with the same email raises unique_violation here and rolls the whole call back.
  INSERT INTO public.users (id, email, password_hash, home_workspace_id) VALUES (v_user, v.email, p_password_hash, v.workspace_id);
  v_member := public.invite_join(v.invite_id, v.workspace_id, v_user, v.role, true);
  RETURN QUERY SELECT 'joined'::text, v_user, v.workspace_id, v_member;
END
$$;

CREATE FUNCTION accept_invite(p_token_hash bytea, p_user_id uuid)
RETURNS TABLE (status text, workspace_id uuid, member_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v record;
  u record;
  v_member uuid;
BEGIN
  SELECT * INTO v FROM public.invite_lock(p_token_hash);
  IF v.status <> 'open' THEN
    RETURN QUERY SELECT v.status, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  SELECT x.id, x.email, x.home_workspace_id INTO u FROM public.users x WHERE x.id = p_user_id FOR UPDATE;
  IF NOT FOUND OR u.email <> v.email THEN
    RETURN QUERY SELECT 'wrong_account'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  IF v.demo THEN
    RETURN QUERY SELECT 'demo_new_account_only'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  PERFORM 1 FROM public.members m WHERE m.workspace_id = v.workspace_id AND m.user_id = p_user_id AND m.removed_at IS NULL;
  IF FOUND THEN
    RETURN QUERY SELECT 'already_member'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  PERFORM 1 FROM public.members m WHERE m.workspace_id = u.home_workspace_id AND m.user_id = p_user_id AND m.removed_at IS NULL;
  IF FOUND THEN
    RETURN QUERY SELECT 'other_workspace'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  v_member := public.invite_join(v.invite_id, v.workspace_id, p_user_id, v.role, false);
  RETURN QUERY SELECT 'joined'::text, v.workspace_id, v_member;
END
$$;

CREATE FUNCTION member_emails()
RETURNS TABLE (user_id uuid, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.id, u.email
  FROM public.members m
  JOIN public.users u ON u.id = m.user_id
  WHERE m.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid AND m.removed_at IS NULL
$$;

ALTER FUNCTION invite_lock(bytea) OWNER TO ap_definer;
ALTER FUNCTION invite_join(uuid, uuid, uuid, text, boolean) OWNER TO ap_definer;
ALTER FUNCTION invite_create_account(bytea, text) OWNER TO ap_definer;
ALTER FUNCTION accept_invite(bytea, uuid) OWNER TO ap_definer;
ALTER FUNCTION member_emails() OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;

REVOKE ALL ON FUNCTION invite_lock(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION invite_join(uuid, uuid, uuid, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION invite_create_account(bytea, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION accept_invite(bytea, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION member_emails() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION invite_create_account(bytea, text) TO ap_web_login;
GRANT EXECUTE ON FUNCTION accept_invite(bytea, uuid) TO ap_web_login;
GRANT EXECUTE ON FUNCTION member_emails() TO ap_app;

-- ─── Demo purge ───
-- The function is owned by ap_demo_purger; replacing it keeps that owner, which needs CREATE on the schema while it happens.
-- The list is the 0026 list with invites before members, which it references.
GRANT CREATE ON SCHEMA public TO ap_demo_purger;
CREATE OR REPLACE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
    'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'erasure_requests', 'consent_receipts', 'captures',
    'interactions', 'opportunity_stage_history', 'opportunities', 'next_actions', 'drafts', 'merges', 'facts', 'identities',
    'source_items', 'imports', 'people', 'organisations', 'events', 'public_tokens', 'ai_usage', 'invites',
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

GRANT SELECT, DELETE ON invites TO ap_demo_purger;

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010, 0017, 0022, 0025 and 0026) so the H3 append-only check sees the guard
-- in this file: the definers above insert audit_log rows and the purge names the append-only tables. Behaviour is unchanged.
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
