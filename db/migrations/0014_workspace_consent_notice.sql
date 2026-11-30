-- 0014: default Consent_Notice text per Workspace (task 11.3, AC-R14.1a). Forward-only.
-- Nullable: NULL means the Workspace has not written its own text and the product default is shown.
-- workspaces already has forced RLS (0001) and ap_app already has UPDATE on it, so no policy or grant changes.

SET ROLE ap_migrator;

ALTER TABLE workspaces ADD COLUMN default_notice_text text CHECK (default_notice_text IS NULL OR char_length(default_notice_text) <= 2000);

RESET ROLE;
