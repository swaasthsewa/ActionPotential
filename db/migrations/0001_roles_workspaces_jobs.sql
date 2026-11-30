-- 0001: roles, uuid_v7(), workspaces, members, jobs (tasks 8.1; AC-R25.1, AC-R25.2, AC-R25.3, AC-R33.4, AC-R33.9, AC-R14.5).
-- Forward-only. Run as a role that may create roles (an admin bootstrap), then as ap_migrator for later files.
-- ap_migrator owns every table. ap_app owns nothing and has no BYPASSRLS. ap_definer owns the two
-- SECURITY DEFINER functions (0002) and is the only role with BYPASSRLS. Passwords are set out of band.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ap_migrator') THEN
    CREATE ROLE ap_migrator NOLOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ap_app') THEN
    CREATE ROLE ap_app NOLOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ap_definer') THEN
    CREATE ROLE ap_definer NOLOGIN BYPASSRLS;
  END IF;
END
$$;

GRANT ap_definer TO ap_migrator;
GRANT USAGE, CREATE ON SCHEMA public TO ap_migrator WITH GRANT OPTION;
GRANT USAGE ON SCHEMA public TO ap_app, ap_definer;

SET ROLE ap_migrator;

-- UUID v7: 48-bit millisecond timestamp, then random bits, version nibble 7.
CREATE OR REPLACE FUNCTION uuid_v7() RETURNS uuid
LANGUAGE sql VOLATILE PARALLEL SAFE AS $$
  SELECT encode(
    set_bit(
      set_bit(
        overlay(uuid_send(gen_random_uuid())
          PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
          FROM 1 FOR 6),
        52, 1),
      53, 1),
    'hex')::uuid
$$;

GRANT EXECUTE ON FUNCTION uuid_v7() TO ap_app, ap_definer;

CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  name text NOT NULL,
  sandbox boolean NOT NULL DEFAULT true,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  signing_key_id text NOT NULL,
  grievance_contact text,
  stall_window_days integer NOT NULL DEFAULT 45 CHECK (stall_window_days > 0),
  retention_overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
  clock_offset_days integer NOT NULL DEFAULT 0,
  demo_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- workspaces has no workspace_id column. RLS still limits the app role to its own row.
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces FORCE ROW LEVEL SECURITY;
CREATE POLICY workspaces_own_row ON workspaces
  USING (id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('app.workspace_id', true), '')::uuid);

CREATE TABLE members (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'staff')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, user_id)
);

ALTER TABLE members ENABLE ROW LEVEL SECURITY;
ALTER TABLE members FORCE ROW LEVEL SECURITY;
CREATE POLICY members_workspace_isolation ON members
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  queue text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  run_after timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, queue, idempotency_key)
);

ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY jobs_workspace_isolation ON jobs
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE INDEX jobs_claim_idx ON jobs (status, run_after);

GRANT SELECT, INSERT, UPDATE ON workspaces TO ap_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON members, jobs TO ap_app;

RESET ROLE;
