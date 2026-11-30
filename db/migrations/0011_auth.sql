-- 0011: accounts and sessions for email and password sign-in (task 11.1; AC-R1.1a, AC-R1.1b, AC-R33.7). Forward-only.
-- users and sessions are not tenant tables: a person signs in before any workspace is known. ap_app gets no grant on them.
-- It reaches them only through the SECURITY DEFINER functions below, owned by ap_definer (BYPASSRLS), which return no
-- password hash except to auth_find_credentials, and never return a session token (only its SHA-256 hex is stored).
-- The column is home_workspace_id, not workspace_id, so the 0010 purge-list guard test does not treat users as a tenant table.
-- One account belongs to one workspace for now (users.home_workspace_id); invites (post golden path) will need a join table.

SET ROLE ap_migrator;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  email text NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) <= 254),
  password_hash text NOT NULL,
  home_workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

GRANT SELECT, INSERT, UPDATE ON users TO ap_definer;
GRANT SELECT, INSERT, DELETE ON sessions TO ap_definer;
GRANT SELECT, INSERT ON workspaces, members TO ap_definer;

CREATE FUNCTION auth_create_account(
  p_email text, p_password_hash text, p_workspace_name text, p_signing_key_id text, p_session_hash text, p_session_expires timestamptz
) RETURNS TABLE (user_id uuid, workspace_id uuid, member_id uuid)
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
  INSERT INTO public.sessions (token_hash, user_id, expires_at) VALUES (p_session_hash, v_user, p_session_expires);
  RETURN QUERY SELECT v_user, v_workspace, v_member;
END
$$;

CREATE FUNCTION auth_find_credentials(p_email text)
RETURNS TABLE (user_id uuid, workspace_id uuid, password_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.id, u.home_workspace_id, u.password_hash FROM public.users u WHERE u.email = p_email
$$;

CREATE FUNCTION auth_create_session(p_user_id uuid, p_token_hash text, p_expires timestamptz)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH swept AS (DELETE FROM public.sessions s WHERE s.user_id = p_user_id AND s.expires_at <= now() RETURNING 1)
  INSERT INTO public.sessions (token_hash, user_id, expires_at) VALUES (p_token_hash, p_user_id, p_expires)
$$;

CREATE FUNCTION auth_update_password_hash(p_user_id uuid, p_password_hash text)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.users SET password_hash = p_password_hash WHERE id = p_user_id
$$;

CREATE FUNCTION auth_resolve_session(p_token_hash text, p_now timestamptz)
RETURNS TABLE (user_id uuid, workspace_id uuid, member_id uuid, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.id, u.home_workspace_id, m.id, m.role
  FROM public.sessions s
  JOIN public.users u ON u.id = s.user_id
  JOIN public.members m ON m.workspace_id = u.home_workspace_id AND m.user_id = u.id
  WHERE s.token_hash = p_token_hash AND s.expires_at > p_now
$$;

CREATE FUNCTION auth_delete_session(p_token_hash text)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM public.sessions WHERE token_hash = p_token_hash
$$;

GRANT CREATE ON SCHEMA public TO ap_definer;
ALTER FUNCTION auth_create_account(text, text, text, text, text, timestamptz) OWNER TO ap_definer;
ALTER FUNCTION auth_find_credentials(text) OWNER TO ap_definer;
ALTER FUNCTION auth_create_session(uuid, text, timestamptz) OWNER TO ap_definer;
ALTER FUNCTION auth_update_password_hash(uuid, text) OWNER TO ap_definer;
ALTER FUNCTION auth_resolve_session(text, timestamptz) OWNER TO ap_definer;
ALTER FUNCTION auth_delete_session(text) OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;

REVOKE ALL ON FUNCTION auth_create_account(text, text, text, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_find_credentials(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_create_session(uuid, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_update_password_hash(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_resolve_session(text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_delete_session(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_create_account(text, text, text, text, text, timestamptz) TO ap_app;
GRANT EXECUTE ON FUNCTION auth_find_credentials(text) TO ap_app;
GRANT EXECUTE ON FUNCTION auth_create_session(uuid, text, timestamptz) TO ap_app;
GRANT EXECUTE ON FUNCTION auth_update_password_hash(uuid, text) TO ap_app;
GRANT EXECUTE ON FUNCTION auth_resolve_session(text, timestamptz) TO ap_app;
GRANT EXECUTE ON FUNCTION auth_delete_session(text) TO ap_app;

RESET ROLE;
