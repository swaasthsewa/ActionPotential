-- 0034: operator console platform tables (CR-01 task 55.1; CR1-R53.1, CR1-R53.2, CR1-R53.3, CR1-R53.5, CR1-R53.6, CR1-R54.1,
-- CR1-P9, CR1-P12; Addendum 16.1, 16.3). Forward-only. The role ap_ops itself was created in 0029.
--   * Platform tables. operators, ops_sessions, ops_audit and process_heartbeats describe the service, not a workspace: they
--     have no workspace_id and no row-level security, and are listed in PLATFORM_TABLES in scripts/check-migration-rls.ts.
--     They hold no personal data of workspace people. An operator's own email is the only address here.
--   * operators: one row per operator, created only by `npm run ops:add-operator` on the server (CR1-R53.3). The email is
--     stored lower case. password_hash is the scrypt string of src/platform/auth/password.ts. totp_secret_box is the
--     AES-256-GCM box of src/ops/secret-box.ts (`v1.<iv>.<tag>.<ciphertext>`, base64url parts) under OPS_TOTP_KEY, so the
--     database never holds a TOTP secret in the clear. totp_last_step is the last accepted 30-second step: a code of that
--     step or an earlier one is refused (replay guard, CR1-R53.1). An operator is disabled, never deleted, because ops_audit
--     rows reference it.
--   * ops_sessions: only the SHA-256 hash of the `ap_ops` cookie token is stored. created_at, last_seen_at and expires_at
--     are written by the App from the Clock; the 30-minute idle rule is checked against last_seen_at by the App, and the
--     8-hour hard limit is also a table check (CR1-R53.2). Sign-out sets revoked_at. No DELETE: rows are kept as a record.
--   * ops_audit: one row per operator write (CR1-R53.5, CR1-P12): operator, action, target kind and id, the values before
--     and after, and the time. Append-only like audit_log: reject_mutation() refuses every UPDATE and DELETE, and TRUNCATE.
--     Callers put only workspace-level fields here (plan codes, charge codes, job ids, workspace ids), never a person's data.
--   * process_heartbeats: the Web, Worker and Scheduler upsert (process, instance) every 30 seconds with the time and the
--     deployed commit (CR1-R54.1). instance is one per process start, so each row spans [started_at, at] of one run, and the
--     Health tab can work out the last 24 hours of uptime from the rows. A process is up while its newest `at` is under
--     90 seconds old (src/platform/heartbeat).
--   * Grants (design, "Operator console"): ap_ops may SELECT, INSERT and UPDATE operators, ops_sessions and
--     process_heartbeats, and only SELECT and INSERT ops_audit (no DELETE anywhere). ap_app, the role of the Worker, the
--     Scheduler and the Web's /api/health, may read and upsert process_heartbeats and nothing else here. ap_ops still has no
--     grant on any workspace table; check:migrations fails on one.

SET ROLE ap_migrator;

CREATE TABLE operators (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  email text NOT NULL UNIQUE CHECK (char_length(email) BETWEEN 3 AND 254 AND email = lower(btrim(email)) AND email ~ '^[^\s@]+@[^\s@]+$'),
  password_hash text NOT NULL CHECK (password_hash ~ '^scrypt\$' AND char_length(password_hash) <= 512),
  totp_secret_box text NOT NULL CHECK (char_length(totp_secret_box) <= 512 AND totp_secret_box ~ '^v[0-9]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  totp_last_step bigint CHECK (totp_last_step >= 0),
  disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ops_sessions (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  operator_id uuid NOT NULL REFERENCES operators (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (last_seen_at >= created_at),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '8 hours'),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE INDEX ops_sessions_operator_idx ON ops_sessions (operator_id, created_at DESC);

CREATE TABLE ops_audit (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  operator_id uuid NOT NULL REFERENCES operators (id),
  action text NOT NULL CHECK (action ~ '^[a-z][a-z0-9_]{1,63}$'),
  target_kind text NOT NULL CHECK (target_kind ~ '^[a-z][a-z0-9_]{1,31}$'),
  target_id text CHECK (target_id IS NULL OR char_length(target_id) BETWEEN 1 AND 200),
  before jsonb CHECK (before IS NULL OR octet_length(before::text) <= 16384),
  after jsonb CHECK (after IS NULL OR octet_length(after::text) <= 16384),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ops_audit_at_idx ON ops_audit (at DESC);
CREATE INDEX ops_audit_operator_idx ON ops_audit (operator_id, at DESC);
CREATE INDEX ops_audit_action_idx ON ops_audit (action, at DESC);
CREATE TRIGGER ops_audit_no_update_delete BEFORE UPDATE OR DELETE ON ops_audit
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER ops_audit_no_truncate BEFORE TRUNCATE ON ops_audit
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();

CREATE TABLE process_heartbeats (
  process text NOT NULL CHECK (process IN ('web', 'worker', 'scheduler')),
  instance text NOT NULL CHECK (instance ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  started_at timestamptz NOT NULL,
  at timestamptz NOT NULL,
  commit text NOT NULL CHECK (commit ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  PRIMARY KEY (process, instance),
  CHECK (at >= started_at)
);
CREATE INDEX process_heartbeats_at_idx ON process_heartbeats (process, at DESC);

REVOKE ALL ON operators, ops_sessions, ops_audit, process_heartbeats FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON operators, ops_sessions, process_heartbeats TO ap_ops;
GRANT SELECT, INSERT ON ops_audit TO ap_ops;
GRANT SELECT, INSERT, UPDATE ON process_heartbeats TO ap_app;

RESET ROLE;
