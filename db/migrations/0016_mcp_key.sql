-- 0016: the MCP_Key (task 26.1, AC-R14.4a, OI-6). Forward-only.
-- The key's SHA-256 hash is stored in public_tokens with kind 'mcp_key' and target_id = the workspace id. No new table:
-- public_tokens already has forced RLS, a workspace policy, the grants ap_app needs (SELECT, INSERT, DELETE) and the
-- resolve_public_token lookup the MCP_Server uses to find the workspace from a key hash.
-- The partial unique index keeps one key per workspace (a new key replaces the old one until revoke ships).

SET ROLE ap_migrator;

ALTER TABLE public_tokens DROP CONSTRAINT IF EXISTS public_tokens_kind_check;
ALTER TABLE public_tokens ADD CONSTRAINT public_tokens_kind_check
  CHECK (kind IN ('visitor_form', 'receipt', 'withdrawal', 'guardian', 'invite', 'mcp_key'));
CREATE UNIQUE INDEX public_tokens_one_mcp_key ON public_tokens (workspace_id) WHERE kind = 'mcp_key';

RESET ROLE;
