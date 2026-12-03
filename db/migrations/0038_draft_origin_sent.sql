-- 0038: where a draft came from, and "I sent it" (CR-02 W1-B1 and W1-B3; CR2-R9.1, CR2-R9.2, CR2-R9.4, CR2-P7; D6 = A).
-- Forward-only; adds columns to drafts only, so its RLS, grants and the demo purge are unchanged, and drafts stays a table the
-- App may update (it is not append-only).
--   * drafts.origin: manual, expo, visitor_qr, guardian, revival, campaign or demo (DRAFT_ORIGINS in
--     src/modules/drafts/contracts.ts), set by composeDraft. Drafts made before this migration read as 'manual'.
--   * drafts.sent_confirmed_at: when the user chose "I sent it". handed_over now means only "opened in the user's own
--     WhatsApp or mail app"; Outcomes, Today and reminders count a draft as sent only from this column. Set only on a
--     handed-over draft, never before its hand-over.
--   * drafts.campaign_id: the campaign of a campaign draft (CR2-R27). Nullable, with no foreign key yet: 0039 (zone ZH) adds it
--     with the campaigns table.
-- Idempotent: every statement checks first, so a second run changes nothing.

SET ROLE ap_migrator;

ALTER TABLE drafts ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'manual';
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS sent_confirmed_at timestamptz;
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS campaign_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'drafts_origin_check' AND conrelid = 'public.drafts'::regclass) THEN
    ALTER TABLE drafts ADD CONSTRAINT drafts_origin_check
      CHECK (origin IN ('manual', 'expo', 'visitor_qr', 'guardian', 'revival', 'campaign', 'demo'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'drafts_sent_after_hand_over_check' AND conrelid = 'public.drafts'::regclass) THEN
    ALTER TABLE drafts ADD CONSTRAINT drafts_sent_after_hand_over_check
      CHECK (sent_confirmed_at IS NULL OR (status = 'handed_over' AND handed_over_at IS NOT NULL));
  END IF;
END
$$;

-- Campaign progress per wave counts drafts by campaign (design, "Campaigns").
CREATE INDEX IF NOT EXISTS drafts_campaign_idx ON drafts (workspace_id, campaign_id) WHERE campaign_id IS NOT NULL;

RESET ROLE;

-- A "sent" Outcome recorded before this migration was the user's own "Sent · remind me in 3 days", so it is their
-- confirmation. Runs as the migrating role (a superuser in CI and locally); where that role is held to row-level security the
-- update touches no row, and those drafts read as handed over and not yet confirmed as sent: the safe side.
UPDATE drafts SET sent_confirmed_at = greatest(outcome_at, handed_over_at)
  WHERE outcome = 'sent' AND sent_confirmed_at IS NULL AND handed_over_at IS NOT NULL AND status = 'handed_over';
