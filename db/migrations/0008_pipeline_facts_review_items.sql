-- 0008: columns the shared pipeline needs on facts, and the Review_Queue table (AC-R31.5, AC-R31.6). Forward-only.
-- facts (0003) has no quote, source or import reference, and its numeric confidence cannot hold the high/medium/low label the
-- pipeline keeps. Source and import ids are opaque text, because importers hand over their own ids. Pipeline ids are 32 hex
-- characters, which Postgres accepts as uuid input.

SET ROLE ap_migrator;

ALTER TABLE facts ADD COLUMN import_ref text;
ALTER TABLE facts ADD COLUMN source_ref text;
ALTER TABLE facts ADD COLUMN quote text;
ALTER TABLE facts ADD COLUMN confidence_label text CHECK (confidence_label IN ('high', 'medium', 'low'));

CREATE TABLE review_items (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  import_ref text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('low_confidence', 'flagged_source', 'extraction_refused')),
  detail text NOT NULL,
  source_ref text NOT NULL,
  fact_id uuid REFERENCES facts (id)
);
ALTER TABLE review_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_items FORCE ROW LEVEL SECURITY;
CREATE POLICY review_items_workspace_isolation ON review_items
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON review_items TO ap_app;

RESET ROLE;
