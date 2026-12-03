-- 0047: the opt-in morning brief setting (CR-02 task W2-D4; CR2-R21.3, CR2-R21.4; decision D3 = A). Spare slot 0047, assigned to
-- zone ZD by Z0 for this. Forward-only.
--   * Five columns on workspaces (one setting per workspace; the row already has forced RLS from 0001 and ap_app already has
--     SELECT and UPDATE on it, so no policy or grant changes, and the demo purge and erasure need no change):
--       brief_enabled      the owner turned the brief on;
--       brief_webhook_enc  the webhook URL sealed with AES-256-GCM under a key derived from CONSENT_MASTER_KEY and the
--                          workspace id (src/modules/scheduler-jobs/brief.ts, `v1.<iv>.<tag>.<ciphertext>`); never in clear;
--       brief_webhook_host the URL's host only, for the settings page and the logs;
--       brief_format       slack | discord | zapier;
--       brief_local_time   HH:MM, in workspaces.timezone.
--   * The brief can be on only with a webhook, a format and a time. The App writes an audit row for every change (on or off,
--     format, time and host; never the URL).
--   * No new table and no SECURITY DEFINER function. The Scheduler's check and send jobs read the row inside their own
--     workspace transaction, and the send job is deduplicated by the job queue's idempotency key (brief:<local day>).

SET ROLE ap_migrator;

ALTER TABLE workspaces
  ADD COLUMN brief_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN brief_webhook_enc text CHECK (brief_webhook_enc IS NULL OR (char_length(brief_webhook_enc) BETWEEN 10 AND 4000 AND brief_webhook_enc LIKE 'v1.%')),
  ADD COLUMN brief_webhook_host text CHECK (brief_webhook_host IS NULL OR char_length(brief_webhook_host) BETWEEN 1 AND 255),
  ADD COLUMN brief_format text CHECK (brief_format IS NULL OR brief_format IN ('slack', 'discord', 'zapier')),
  ADD COLUMN brief_local_time text CHECK (brief_local_time IS NULL OR brief_local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

ALTER TABLE workspaces
  ADD CONSTRAINT workspaces_brief_complete CHECK (
    NOT brief_enabled OR (brief_webhook_enc IS NOT NULL AND brief_webhook_host IS NOT NULL AND brief_format IS NOT NULL AND brief_local_time IS NOT NULL)
  ),
  ADD CONSTRAINT workspaces_brief_host_with_url CHECK ((brief_webhook_enc IS NULL) = (brief_webhook_host IS NULL));

RESET ROLE;
