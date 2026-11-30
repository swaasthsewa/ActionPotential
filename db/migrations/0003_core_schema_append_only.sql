-- 0003: core schema, forced RLS, append-only triggers (task 8.3; AC-R25.1, AC-R26.1a, AC-R26.2, AC-R33.9, AC-R37.12).
-- Tenant tables carry workspace_id, forced RLS and a workspace policy. audit_log, consent_receipts, consent_events
-- and ledger_checkpoints reject UPDATE, DELETE and TRUNCATE; corrections are new rows.
-- The ledger_checkpoints trigger is created now (empty table, checkpoint seam) so the append-only guard passes.

SET ROLE ap_migrator;

CREATE FUNCTION reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % rejected', TG_TABLE_NAME, TG_OP USING ERRCODE = 'integrity_constraint_violation';
END
$$;

CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  name text NOT NULL,
  kind text NOT NULL,
  venue text,
  starts_on date,
  ends_on date,
  notice_version text,
  qr_token_hash bytea
);
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE events FORCE ROW LEVEL SECURITY;
CREATE POLICY events_workspace_isolation ON events
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON events TO ap_app;

CREATE TABLE imports (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL,
  file_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  started_by uuid REFERENCES members (id),
  UNIQUE (workspace_id, source, file_hash)
);
ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE imports FORCE ROW LEVEL SECURITY;
CREATE POLICY imports_workspace_isolation ON imports
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON imports TO ap_app;

CREATE TABLE organisations (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  name text NOT NULL,
  domain text,
  city text,
  sector text
);
ALTER TABLE organisations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organisations FORCE ROW LEVEL SECURITY;
CREATE POLICY organisations_workspace_isolation ON organisations
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON organisations TO ap_app;

CREATE TABLE people (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  display_name text NOT NULL,
  title text,
  organisation_id uuid REFERENCES organisations (id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'withdrawn', 'erased')),
  minor_flag boolean NOT NULL DEFAULT false
);
ALTER TABLE people ENABLE ROW LEVEL SECURITY;
ALTER TABLE people FORCE ROW LEVEL SECURITY;
CREATE POLICY people_workspace_isolation ON people
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON people TO ap_app;

CREATE TABLE source_items (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  import_id uuid REFERENCES imports (id),
  kind text NOT NULL,
  occurred_at timestamptz,
  author_label text,
  raw_ref text,
  text text,
  client_capture_id text,
  UNIQUE (workspace_id, client_capture_id)
);
ALTER TABLE source_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_items FORCE ROW LEVEL SECURITY;
CREATE POLICY source_items_workspace_isolation ON source_items
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON source_items TO ap_app;

CREATE TABLE identities (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id uuid NOT NULL REFERENCES people (id),
  kind text NOT NULL,
  value_normalised text NOT NULL,
  verified boolean NOT NULL DEFAULT false,
  UNIQUE (workspace_id, kind, value_normalised)
);
ALTER TABLE identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE identities FORCE ROW LEVEL SECURITY;
CREATE POLICY identities_workspace_isolation ON identities
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON identities TO ap_app;

CREATE TABLE merges (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  survivor_person_id uuid NOT NULL REFERENCES people (id),
  merged_person_id uuid NOT NULL REFERENCES people (id),
  rule text NOT NULL,
  status text NOT NULL,
  snapshot jsonb NOT NULL,
  decided_by uuid REFERENCES members (id)
);
ALTER TABLE merges ENABLE ROW LEVEL SECURITY;
ALTER TABLE merges FORCE ROW LEVEL SECURITY;
CREATE POLICY merges_workspace_isolation ON merges
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON merges TO ap_app;

CREATE TABLE facts (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id uuid REFERENCES people (id),
  organisation_id uuid REFERENCES organisations (id),
  kind text NOT NULL,
  value jsonb NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  confidence numeric(4,3),
  status text NOT NULL DEFAULT 'proposed'
);
ALTER TABLE facts ENABLE ROW LEVEL SECURITY;
ALTER TABLE facts FORCE ROW LEVEL SECURITY;
CREATE POLICY facts_workspace_isolation ON facts
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON facts TO ap_app;

CREATE TABLE interactions (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id uuid NOT NULL REFERENCES people (id),
  source_item_id uuid REFERENCES source_items (id),
  channel text NOT NULL,
  direction text NOT NULL,
  occurred_at timestamptz NOT NULL,
  summary text
);
ALTER TABLE interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE interactions FORCE ROW LEVEL SECURITY;
CREATE POLICY interactions_workspace_isolation ON interactions
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON interactions TO ap_app;

CREATE TABLE opportunities (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id uuid NOT NULL REFERENCES people (id),
  organisation_id uuid REFERENCES organisations (id),
  stage text NOT NULL,
  value_minor bigint,
  currency text,
  last_activity_at timestamptz,
  stall_reason text,
  revival_score numeric(6,3)
);
ALTER TABLE opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE opportunities FORCE ROW LEVEL SECURITY;
CREATE POLICY opportunities_workspace_isolation ON opportunities
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON opportunities TO ap_app;

CREATE TABLE next_actions (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id uuid NOT NULL REFERENCES people (id),
  kind text NOT NULL,
  due_on date,
  reason text,
  status text NOT NULL DEFAULT 'open'
);
ALTER TABLE next_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE next_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY next_actions_workspace_isolation ON next_actions
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON next_actions TO ap_app;

CREATE TABLE drafts (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id uuid NOT NULL REFERENCES people (id),
  channel text NOT NULL,
  purpose text NOT NULL,
  body text NOT NULL,
  evidence_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'draft',
  blocked_reason text,
  approved_by uuid REFERENCES members (id),
  handed_over_at timestamptz
);
ALTER TABLE drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY drafts_workspace_isolation ON drafts
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON drafts TO ap_app;

CREATE TABLE consent_receipts (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id uuid NOT NULL REFERENCES people (id),
  purpose text NOT NULL,
  channel text NOT NULL,
  basis text NOT NULL,
  method text NOT NULL,
  notice_version text NOT NULL,
  captured_by uuid REFERENCES members (id),
  captured_at timestamptz NOT NULL,
  evidence_ref text,
  guardian jsonb,
  field_hashes jsonb NOT NULL,
  field_salts jsonb,
  payload_digest bytea NOT NULL,
  key_id text NOT NULL,
  signature bytea NOT NULL,
  public_token_hash bytea
);
ALTER TABLE consent_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY cr_workspace_isolation ON consent_receipts
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE TRIGGER cr_append_only_rows BEFORE UPDATE OR DELETE ON consent_receipts
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER cr_append_only_truncate BEFORE TRUNCATE ON consent_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
GRANT SELECT, INSERT ON consent_receipts TO ap_app;

CREATE TABLE consent_events (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  receipt_id uuid NOT NULL REFERENCES consent_receipts (id),
  seq bigint NOT NULL CHECK (seq >= 1),
  kind text NOT NULL,
  at timestamptz NOT NULL,
  actor text NOT NULL,
  payload_digest bytea NOT NULL,
  prev_hash bytea,
  hash bytea NOT NULL,
  UNIQUE (workspace_id, seq)
);
ALTER TABLE consent_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_events FORCE ROW LEVEL SECURITY;
CREATE POLICY ce_workspace_isolation ON consent_events
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE TRIGGER ce_append_only_rows BEFORE UPDATE OR DELETE ON consent_events
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER ce_append_only_truncate BEFORE TRUNCATE ON consent_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
GRANT SELECT, INSERT ON consent_events TO ap_app;

CREATE TABLE ledger_checkpoints (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  seq bigint NOT NULL,
  head_hash bytea NOT NULL,
  at timestamptz NOT NULL,
  key_id text NOT NULL,
  signature bytea NOT NULL
);
ALTER TABLE ledger_checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_checkpoints FORCE ROW LEVEL SECURITY;
CREATE POLICY ledger_checkpoints_workspace_isolation ON ledger_checkpoints
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE TRIGGER ledger_checkpoints_no_update_delete BEFORE UPDATE OR DELETE ON ledger_checkpoints
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER ledger_checkpoints_no_truncate BEFORE TRUNCATE ON ledger_checkpoints
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
GRANT SELECT, INSERT ON ledger_checkpoints TO ap_app;

CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  before jsonb,
  after jsonb,
  request_id text
);
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_log_workspace_isolation ON audit_log
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
GRANT SELECT, INSERT ON audit_log TO ap_app;

CREATE INDEX identities_lookup_idx ON identities (workspace_id, kind, value_normalised);
CREATE INDEX opportunities_stage_score_idx ON opportunities (workspace_id, stage, revival_score DESC);
CREATE INDEX next_actions_due_idx ON next_actions (workspace_id, due_on);
CREATE INDEX ce_receipt_idx ON consent_events (workspace_id, receipt_id, at);

RESET ROLE;
