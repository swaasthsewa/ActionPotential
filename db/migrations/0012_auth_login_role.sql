-- 0012: hardens the sign-in functions of 0011 (review of PR #12). Forward-only.
-- 1. ap_web_login is a NOLOGIN role (infra adds LOGIN or a member user and a password) used only by the Web process's auth pool
--    (env AUTH_DATABASE_URL). It has no table grants and no BYPASSRLS. The three functions that can take over an account
--    (auth_find_credentials, auth_create_session, auth_update_password_hash) are revoked from ap_app, which the Worker and the
--    Scheduler use, and granted to ap_web_login only. A compromised Worker handler can no longer mint a session or read a hash.
-- 2. auth_create_account loses its session arguments: sign-up no longer signs the person in (the response must be the same for a
--    new and a registered email), so the old six-argument function is dropped and a four-argument one replaces it.
-- 3. auth_create_session keeps at most 10 sessions per user (the newest), and purge_expired_sessions() removes every expired row.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ap_web_login') THEN
    CREATE ROLE ap_web_login NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO ap_web_login;

SET ROLE ap_migrator;

DROP FUNCTION auth_create_account(text, text, text, text, text, timestamptz);

CREATE FUNCTION auth_create_account(p_email text, p_password_hash text, p_workspace_name text, p_signing_key_id text)
RETURNS TABLE (user_id uuid, workspace_id uuid, member_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_workspace uuid;
  v_user uuid := public.uuid_v7();
  v_member uuid;
BEGIN
  -- A duplicate email raises unique_violation (23505) at the users insert and rolls the whole call back.
  INSERT INTO public.workspaces (name, signing_key_id) VALUES (p_workspace_name, p_signing_key_id) RETURNING id INTO v_workspace;
  INSERT INTO public.users (id, email, password_hash, home_workspace_id) VALUES (v_user, p_email, p_password_hash, v_workspace);
  INSERT INTO public.members (workspace_id, user_id, role) VALUES (v_workspace, v_user, 'owner') RETURNING id INTO v_member;
  RETURN QUERY SELECT v_user, v_workspace, v_member;
END
$$;

CREATE OR REPLACE FUNCTION auth_create_session(p_user_id uuid, p_token_hash text, p_expires timestamptz)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  DELETE FROM public.sessions s WHERE s.user_id = p_user_id AND s.expires_at <= now();
  -- Keep the newest 9, so the row inserted next makes 10.
  DELETE FROM public.sessions s WHERE s.token_hash IN (
    SELECT o.token_hash FROM public.sessions o WHERE o.user_id = p_user_id ORDER BY o.created_at DESC, o.token_hash OFFSET 9
  );
  INSERT INTO public.sessions (token_hash, user_id, expires_at) VALUES (p_token_hash, p_user_id, p_expires);
END
$$;

CREATE FUNCTION purge_expired_sessions()
RETURNS bigint
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH gone AS (DELETE FROM public.sessions s WHERE s.expires_at <= now() RETURNING 1) SELECT count(*) FROM gone
$$;

GRANT CREATE ON SCHEMA public TO ap_definer;
ALTER FUNCTION auth_create_account(text, text, text, text) OWNER TO ap_definer;
ALTER FUNCTION purge_expired_sessions() OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;

REVOKE ALL ON FUNCTION auth_create_account(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION purge_expired_sessions() FROM PUBLIC;

REVOKE EXECUTE ON FUNCTION auth_find_credentials(text) FROM ap_app;
REVOKE EXECUTE ON FUNCTION auth_create_session(uuid, text, timestamptz) FROM ap_app;
REVOKE EXECUTE ON FUNCTION auth_update_password_hash(uuid, text) FROM ap_app;

GRANT EXECUTE ON FUNCTION auth_create_account(text, text, text, text) TO ap_web_login;
GRANT EXECUTE ON FUNCTION auth_find_credentials(text) TO ap_web_login;
GRANT EXECUTE ON FUNCTION auth_create_session(uuid, text, timestamptz) TO ap_web_login;
GRANT EXECUTE ON FUNCTION auth_update_password_hash(uuid, text) TO ap_web_login;
GRANT EXECUTE ON FUNCTION auth_resolve_session(text, timestamptz) TO ap_web_login;
GRANT EXECUTE ON FUNCTION auth_delete_session(text) TO ap_web_login;
GRANT EXECUTE ON FUNCTION purge_expired_sessions() TO ap_web_login, ap_app;

RESET ROLE;
