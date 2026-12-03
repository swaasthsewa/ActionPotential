-- 0043: password reset (CR-02 task W2-A6; CR2-R18.1 to CR2-R18.4; design "Password reset (D1)", decision D1). Forward-only.
--   * password_reset_tokens (platform table: an account is not a workspace row, so like users and sessions it has no
--     workspace_id and no row-level security; listed in PLATFORM_TABLES in scripts/check-migration-rls.ts). One row per reset
--     link. Only the SHA-256 hash of the link's token is stored (32 bytes; the token is 32 random bytes, src/platform/auth/reset.ts).
--     delivery is 'mail' (asked for on /reset/request and mailed through the account mail port) or 'issued' (made by an owner
--     for a member on /admin, issued_by_user, or by an Operator for a workspace owner on /ops, issued_by_operator; shown once
--     to the issuer). A link lives 30 minutes (a table check), works once (used_at), and stops working when another link of
--     the same account is used (void_at). No role may read the table or change it directly: only the functions below.
--   * account_mail_outbox (platform table): the Simulator sender's outbox (src/platform/account-mail/simulator.ts), used in
--     development, tests and sandbox sites instead of a real sender (CR2-R18.4). Each row is one account mail to a users
--     row's own address (the writer refuses any other address, D1). Rows older than a day are deleted on the next write,
--     because a body holds a reset link. Only the database owner reads it (the e2e spec, through ADMIN_DATABASE_URL).
--   * Functions. Each is SECURITY DEFINER with a pinned search_path, revoked from PUBLIC, and executable by one role:
--       ap_web_login (the Web process's auth pool, AUTH_DATABASE_URL; 0012), because a reset can take over an account and
--       0012 keeps every such function away from ap_app, which the Worker and Scheduler also use:
--         auth_request_password_reset(email, token_hash)   stores a 'mail' link for an active account; at most 3 in 30 minutes
--                                                           per account; returns the link id and the account's own address, or
--                                                           no row (unknown email, removed member, too many). One masked audit
--                                                           row (password.reset_requested, actor 'system': anyone may ask) in
--                                                           the home workspace.
--         auth_password_reset_mailed(reset_id, sender, sent) one audit row for the mail outcome (password.reset_mailed or
--                                                           password.reset_mail_failed), for a 'mail' link of the last hour.
--         auth_password_reset_status(token_hash)            'open', 'used', 'expired' or 'unknown', with the account's email for
--                                                           an open link only (the link holder may set its password anyway).
--         auth_use_password_reset(token_hash, password_hash) sets the new scrypt hash, marks the link used, voids the account's
--                                                           other open links, deletes every session of the account, and writes
--                                                           one audit row (password.reset). Returns a status word.
--         auth_issue_member_reset(session_hash, member_id, token_hash)
--                                                           the owner's "Make a reset link": the issuer is read from their own
--                                                           live session (an active owner), the member must be an active member
--                                                           of that workspace and not the issuer (a co-owner may be the target,
--                                                           as an owner may already remove a co-owner). It voids the member's
--                                                           earlier open issued links. One audit row (member.reset_link).
--         password_reset_issuer_ok (SECURITY INVOKER, called by the two above): an issued link stops working when its owner
--                                                           is no longer an active owner there, or its Operator is disabled.
--         account_mail_outbox_add(to, kind, subject, body)  the Simulator's only writer.
--       ap_ops (the operator console), owned by ap_ops_definer like every ops_ function (0035):
--         ops_issue_owner_reset(workspace_id, email, token_hash, operator_id)
--                                                           an Operator makes a link for an active owner of a workspace that is
--                                                           not a demo copy; the Operator types the owner's email (the console
--                                                           shows no member data, CR1-P9) and the function checks it. Exactly one
--                                                           ops_audit row (password_reset_issued, workspace-level fields only).
--     ap_ops_definer gains SELECT on users (id, email, home_workspace_id) only, never password_hash, and INSERT on
--     password_reset_tokens. ap_definer gains SELECT and INSERT on password_reset_tokens, UPDATE of used_at and void_at only,
--     SELECT, INSERT and DELETE on account_mail_outbox, and SELECT (id, disabled) on operators. ap_app gets nothing here.
--   * Times come from the database clock (now()), as for invites: the 30 minutes are real time, also in a demo copy. Audit rows
--     carry the workspace's clock offset, as invite_join (0028) does.
--   * The demo purge deletes a demo copy's users; their links go with them (ON DELETE CASCADE). The outbox has no foreign key:
--     its rows are swept after a day.

SET ROLE ap_migrator;

CREATE TABLE password_reset_tokens (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  delivery text NOT NULL CHECK (delivery IN ('mail', 'issued')),
  issued_by_user uuid REFERENCES users (id) ON DELETE CASCADE,
  issued_by_operator uuid REFERENCES operators (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  void_at timestamptz,
  CHECK (expires_at = created_at + interval '30 minutes'),
  CHECK ((delivery = 'mail' AND issued_by_user IS NULL AND issued_by_operator IS NULL) OR (delivery = 'issued' AND num_nonnulls(issued_by_user, issued_by_operator) = 1)),
  CHECK (issued_by_user IS NULL OR issued_by_user <> user_id),
  CHECK (used_at IS NULL OR void_at IS NULL),
  CHECK (used_at IS NULL OR used_at >= created_at)
); -- non-tenant: a platform table (accounts are cross-workspace), see PLATFORM_TABLES
CREATE INDEX password_reset_tokens_user_idx ON password_reset_tokens (user_id, created_at DESC);

CREATE TABLE account_mail_outbox (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  to_address text NOT NULL CHECK (to_address = lower(to_address) AND char_length(to_address) BETWEEN 3 AND 254),
  kind text NOT NULL CHECK (kind IN ('password_reset')),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200 AND subject !~ '[\r\n]'),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
); -- non-tenant: the Simulator outbox, a platform table, see PLATFORM_TABLES
CREATE INDEX account_mail_outbox_to_idx ON account_mail_outbox (to_address, created_at DESC);

REVOKE ALL ON password_reset_tokens, account_mail_outbox FROM PUBLIC;
GRANT SELECT, INSERT ON password_reset_tokens TO ap_definer;
GRANT UPDATE (used_at, void_at) ON password_reset_tokens TO ap_definer;
GRANT SELECT, INSERT, DELETE ON account_mail_outbox TO ap_definer;
GRANT SELECT (id, disabled) ON operators TO ap_definer;
GRANT SELECT (id, email, home_workspace_id) ON users TO ap_ops_definer;
GRANT INSERT ON password_reset_tokens TO ap_ops_definer;

-- ─── Self-service: ask for a mailed link ───

CREATE FUNCTION auth_request_password_reset(p_email text, p_token_hash bytea)
RETURNS TABLE (reset_id uuid, to_address text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  u record;
  v_member uuid;
  v_recent integer;
  v_offset integer;
  v_id uuid := public.uuid_v7();
BEGIN
  -- Locks the account row, so two requests at once cannot both pass the count below.
  SELECT x.id, x.email, x.home_workspace_id INTO u FROM public.users x WHERE x.email = p_email FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT m.id INTO v_member FROM public.members m
  WHERE m.workspace_id = u.home_workspace_id AND m.user_id = u.id AND m.removed_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_recent FROM public.password_reset_tokens t
  WHERE t.user_id = u.id AND t.delivery = 'mail' AND t.created_at > now() - interval '30 minutes';
  IF v_recent >= 3 THEN
    RETURN;
  END IF;
  INSERT INTO public.password_reset_tokens (id, token_hash, user_id, delivery, created_at, expires_at)
  VALUES (v_id, p_token_hash, u.id, 'mail', now(), now() + interval '30 minutes');
  SELECT w.clock_offset_days INTO v_offset FROM public.workspaces w WHERE w.id = u.home_workspace_id;
  INSERT INTO public.audit_log (workspace_id, created_at, actor, action, entity, entity_id, before, after)
  VALUES (
    u.home_workspace_id, now() + make_interval(days => coalesce(v_offset, 0)), 'system', 'password.reset_requested', 'member',
    v_member::text, NULL, jsonb_build_object('resetId', v_id, 'delivery', 'mail')
  );
  RETURN QUERY SELECT v_id, u.email;
END
$$;

CREATE FUNCTION auth_password_reset_mailed(p_reset_id uuid, p_sender text, p_sent boolean)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_ws uuid;
  v_member uuid;
  v_offset integer;
BEGIN
  IF p_sender IS NULL OR p_sender NOT IN ('simulator', 'live') OR p_sent IS NULL THEN
    RAISE EXCEPTION 'unknown account mail sender' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT u.home_workspace_id, m.id INTO v_ws, v_member
  FROM public.password_reset_tokens t
  JOIN public.users u ON u.id = t.user_id
  JOIN public.members m ON m.workspace_id = u.home_workspace_id AND m.user_id = u.id
  WHERE t.id = p_reset_id AND t.delivery = 'mail' AND t.created_at > now() - interval '1 hour';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT w.clock_offset_days INTO v_offset FROM public.workspaces w WHERE w.id = v_ws;
  INSERT INTO public.audit_log (workspace_id, created_at, actor, action, entity, entity_id, before, after)
  VALUES (
    v_ws, now() + make_interval(days => coalesce(v_offset, 0)), 'system',
    CASE WHEN p_sent THEN 'password.reset_mailed' ELSE 'password.reset_mail_failed' END, 'member', v_member::text, NULL,
    jsonb_build_object('resetId', p_reset_id, 'sender', p_sender)
  );
END
$$;

-- ─── Opening and using a link ───

-- An issued link works only while its issuer still could issue it: the owner is still an active owner of the account's
-- workspace, or the Operator is not disabled. A mailed link has no issuer. SECURITY INVOKER, owned by ap_definer, EXECUTE
-- revoked from PUBLIC: only the two definers below (which run as ap_definer) call it, as invite_join (0028).
CREATE FUNCTION password_reset_issuer_ok(p_user uuid, p_operator uuid, p_workspace uuid)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT (p_user IS NULL OR EXISTS (
            SELECT 1 FROM public.members m JOIN public.users u ON u.id = m.user_id AND u.home_workspace_id = m.workspace_id
            WHERE m.user_id = p_user AND m.workspace_id = p_workspace AND m.role = 'owner' AND m.removed_at IS NULL))
     AND (p_operator IS NULL OR EXISTS (SELECT 1 FROM public.operators o WHERE o.id = p_operator AND NOT o.disabled))
$$;

CREATE FUNCTION auth_password_reset_status(p_token_hash bytea)
RETURNS TABLE (status text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t record;
BEGIN
  SELECT r.expires_at, r.used_at, r.void_at, u.email AS email,
    (m.id IS NOT NULL AND public.password_reset_issuer_ok(r.issued_by_user, r.issued_by_operator, u.home_workspace_id)) AS active
  INTO t
  FROM public.password_reset_tokens r
  JOIN public.users u ON u.id = r.user_id
  LEFT JOIN public.members m ON m.workspace_id = u.home_workspace_id AND m.user_id = u.id AND m.removed_at IS NULL
  WHERE r.token_hash = p_token_hash;
  IF NOT FOUND OR NOT t.active THEN
    RETURN QUERY SELECT 'unknown'::text, NULL::text;
  ELSIF t.used_at IS NOT NULL OR t.void_at IS NOT NULL THEN
    RETURN QUERY SELECT 'used'::text, NULL::text;
  ELSIF t.expires_at <= now() THEN
    RETURN QUERY SELECT 'expired'::text, NULL::text;
  ELSE
    RETURN QUERY SELECT 'open'::text, t.email;
  END IF;
END
$$;

CREATE FUNCTION auth_use_password_reset(p_token_hash bytea, p_password_hash text)
RETURNS TABLE (status text, user_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t record;
  v_ws uuid;
  v_member uuid;
  v_offset integer;
  v_ended bigint;
BEGIN
  IF p_password_hash IS NULL OR p_password_hash !~ '^scrypt\$' OR char_length(p_password_hash) > 512 THEN
    RAISE EXCEPTION 'not a password hash' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT r.id, r.user_id, r.delivery, r.issued_by_user, r.issued_by_operator, r.expires_at, r.used_at, r.void_at INTO t
  FROM public.password_reset_tokens r WHERE r.token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'unknown'::text, NULL::uuid;
    RETURN;
  END IF;
  IF t.used_at IS NOT NULL OR t.void_at IS NOT NULL THEN
    RETURN QUERY SELECT 'used'::text, NULL::uuid;
    RETURN;
  END IF;
  IF t.expires_at <= now() THEN
    RETURN QUERY SELECT 'expired'::text, NULL::uuid;
    RETURN;
  END IF;
  SELECT u.home_workspace_id, m.id INTO v_ws, v_member
  FROM public.users u
  JOIN public.members m ON m.workspace_id = u.home_workspace_id AND m.user_id = u.id AND m.removed_at IS NULL
  WHERE u.id = t.user_id
  FOR UPDATE OF u;
  IF NOT FOUND OR NOT public.password_reset_issuer_ok(t.issued_by_user, t.issued_by_operator, v_ws) THEN
    RETURN QUERY SELECT 'unknown'::text, NULL::uuid;
    RETURN;
  END IF;
  UPDATE public.users SET password_hash = p_password_hash WHERE id = t.user_id;
  UPDATE public.password_reset_tokens SET used_at = now() WHERE id = t.id;
  UPDATE public.password_reset_tokens r SET void_at = now()
  WHERE r.user_id = t.user_id AND r.id <> t.id AND r.used_at IS NULL AND r.void_at IS NULL;
  DELETE FROM public.sessions s WHERE s.user_id = t.user_id;
  GET DIAGNOSTICS v_ended = ROW_COUNT;
  SELECT w.clock_offset_days INTO v_offset FROM public.workspaces w WHERE w.id = v_ws;
  INSERT INTO public.audit_log (workspace_id, created_at, actor, action, entity, entity_id, before, after)
  VALUES (
    v_ws, now() + make_interval(days => coalesce(v_offset, 0)), v_member::text, 'password.reset', 'member', v_member::text, NULL,
    jsonb_build_object(
      'resetId', t.id, 'delivery', t.delivery,
      'issuedBy', CASE WHEN t.issued_by_operator IS NOT NULL THEN 'operator' WHEN t.issued_by_user IS NOT NULL THEN 'owner' ELSE NULL END,
      'sessionsEnded', v_ended
    )
  );
  RETURN QUERY SELECT 'done'::text, t.user_id;
END
$$;

-- ─── Issued links ───

CREATE FUNCTION auth_issue_member_reset(p_session_hash text, p_member_id uuid, p_token_hash bytea)
RETURNS TABLE (status text, reset_id uuid, expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_issuer_user uuid;
  v_issuer_member uuid;
  v_ws uuid;
  v_target uuid;
  v_offset integer;
  v_id uuid := public.uuid_v7();
BEGIN
  -- The issuer is whoever holds this live session, and must be an active owner of their home workspace.
  SELECT u.id, m.id, u.home_workspace_id INTO v_issuer_user, v_issuer_member, v_ws
  FROM public.sessions s
  JOIN public.users u ON u.id = s.user_id
  JOIN public.members m ON m.workspace_id = u.home_workspace_id AND m.user_id = u.id
  WHERE s.token_hash = p_session_hash AND s.expires_at > now() AND m.removed_at IS NULL AND m.role = 'owner';
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_owner'::text, NULL::uuid, NULL::timestamptz;
    RETURN;
  END IF;
  SELECT m.user_id INTO v_target
  FROM public.members m JOIN public.users u ON u.id = m.user_id AND u.home_workspace_id = m.workspace_id
  WHERE m.id = p_member_id AND m.workspace_id = v_ws AND m.removed_at IS NULL;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::timestamptz;
    RETURN;
  END IF;
  IF v_target = v_issuer_user THEN
    RETURN QUERY SELECT 'self'::text, NULL::uuid, NULL::timestamptz;
    RETURN;
  END IF;
  -- One open issued link per member: a new one replaces the earlier ones.
  UPDATE public.password_reset_tokens r SET void_at = now()
  WHERE r.user_id = v_target AND r.delivery = 'issued' AND r.used_at IS NULL AND r.void_at IS NULL;
  INSERT INTO public.password_reset_tokens (id, token_hash, user_id, delivery, issued_by_user, created_at, expires_at)
  VALUES (v_id, p_token_hash, v_target, 'issued', v_issuer_user, now(), now() + interval '30 minutes');
  SELECT w.clock_offset_days INTO v_offset FROM public.workspaces w WHERE w.id = v_ws;
  INSERT INTO public.audit_log (workspace_id, created_at, actor, action, entity, entity_id, before, after)
  VALUES (
    v_ws, now() + make_interval(days => coalesce(v_offset, 0)), v_issuer_member::text, 'member.reset_link', 'member', p_member_id::text, NULL,
    jsonb_build_object('resetId', v_id, 'delivery', 'issued', 'expiresAt', now() + interval '30 minutes')
  );
  RETURN QUERY SELECT 'issued'::text, v_id, now() + interval '30 minutes';
END
$$;

CREATE FUNCTION ops_issue_owner_reset(p_workspace_id uuid, p_email text, p_token_hash bytea, p_operator_id uuid)
RETURNS TABLE (reset_id uuid, expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_disabled boolean;
  v_demo boolean;
  v_user uuid;
  v_id uuid := public.uuid_v7();
BEGIN
  SELECT o.disabled INTO v_disabled FROM public.operators o WHERE o.id = p_operator_id;
  IF NOT FOUND OR v_disabled THEN
    RAISE EXCEPTION 'not an active operator' USING ERRCODE = 'insufficient_privilege', HINT = 'not_operator';
  END IF;
  SELECT (w.demo_expires_at IS NOT NULL) INTO v_demo FROM public.workspaces w WHERE w.id = p_workspace_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'there is no such workspace' USING ERRCODE = 'no_data_found', HINT = 'no_workspace';
  END IF;
  IF v_demo THEN
    RAISE EXCEPTION 'a demo copy needs no reset link' USING ERRCODE = 'invalid_parameter_value', HINT = 'demo_copy';
  END IF;
  SELECT u.id INTO v_user
  FROM public.users u
  JOIN public.members m ON m.workspace_id = u.home_workspace_id AND m.user_id = u.id
  WHERE u.email = lower(btrim(p_email)) AND u.home_workspace_id = p_workspace_id AND m.role = 'owner' AND m.removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'that email is not an owner of the workspace' USING ERRCODE = 'no_data_found', HINT = 'not_owner';
  END IF;
  INSERT INTO public.password_reset_tokens (id, token_hash, user_id, delivery, issued_by_operator, created_at, expires_at)
  VALUES (v_id, p_token_hash, v_user, 'issued', p_operator_id, now(), now() + interval '30 minutes');
  INSERT INTO public.ops_audit (operator_id, action, target_kind, target_id, before, after)
  VALUES (p_operator_id, 'password_reset_issued', 'workspace', p_workspace_id::text, NULL,
    jsonb_build_object('reset_id', v_id, 'expires_at', now() + interval '30 minutes'));
  RETURN QUERY SELECT v_id, now() + interval '30 minutes';
END
$$;

-- ─── The Simulator outbox ───

CREATE FUNCTION account_mail_outbox_add(p_to text, p_kind text, p_subject text, p_body text)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_id uuid := public.uuid_v7();
BEGIN
  -- D1: account mail goes only to an account's own address.
  PERFORM 1 FROM public.users u WHERE u.email = p_to;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'account mail goes only to an account''s own address' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  DELETE FROM public.account_mail_outbox o WHERE o.created_at < now() - interval '1 day';
  INSERT INTO public.account_mail_outbox (id, to_address, kind, subject, body) VALUES (v_id, p_to, p_kind, p_subject, p_body);
  RETURN v_id;
END
$$;

-- ─── Owners and grants ───

GRANT CREATE ON SCHEMA public TO ap_definer;
ALTER FUNCTION password_reset_issuer_ok(uuid, uuid, uuid) OWNER TO ap_definer;
ALTER FUNCTION auth_request_password_reset(text, bytea) OWNER TO ap_definer;
ALTER FUNCTION auth_password_reset_mailed(uuid, text, boolean) OWNER TO ap_definer;
ALTER FUNCTION auth_password_reset_status(bytea) OWNER TO ap_definer;
ALTER FUNCTION auth_use_password_reset(bytea, text) OWNER TO ap_definer;
ALTER FUNCTION auth_issue_member_reset(text, uuid, bytea) OWNER TO ap_definer;
ALTER FUNCTION account_mail_outbox_add(text, text, text, text) OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;

GRANT CREATE ON SCHEMA public TO ap_ops_definer;
ALTER FUNCTION ops_issue_owner_reset(uuid, text, bytea, uuid) OWNER TO ap_ops_definer;
REVOKE CREATE ON SCHEMA public FROM ap_ops_definer;

REVOKE ALL ON FUNCTION password_reset_issuer_ok(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_request_password_reset(text, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_password_reset_mailed(uuid, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_password_reset_status(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_use_password_reset(bytea, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_issue_member_reset(text, uuid, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION account_mail_outbox_add(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ops_issue_owner_reset(uuid, text, bytea, uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION auth_request_password_reset(text, bytea) TO ap_web_login;
GRANT EXECUTE ON FUNCTION auth_password_reset_mailed(uuid, text, boolean) TO ap_web_login;
GRANT EXECUTE ON FUNCTION auth_password_reset_status(bytea) TO ap_web_login;
GRANT EXECUTE ON FUNCTION auth_use_password_reset(bytea, text) TO ap_web_login;
GRANT EXECUTE ON FUNCTION auth_issue_member_reset(text, uuid, bytea) TO ap_web_login;
GRANT EXECUTE ON FUNCTION account_mail_outbox_add(text, text, text, text) TO ap_web_login;
GRANT EXECUTE ON FUNCTION ops_issue_owner_reset(uuid, text, bytea, uuid) TO ap_ops;

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0028 and 0035) so the append-only check sees the guards in this file: the
-- functions above insert audit_log and ops_audit rows. Behaviour is unchanged.
CREATE OR REPLACE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER ops_audit_no_update_delete BEFORE UPDATE OR DELETE ON ops_audit
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

RESET ROLE;
