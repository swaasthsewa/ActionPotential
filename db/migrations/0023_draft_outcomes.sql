-- 0023: what happened after a Draft was handed over (CR1-R32.1, OD-M = A). Forward-only; adds columns only.
-- drafts.outcome is one of sent, replied, clear_no, won, lost, recorded by recordOutcome (src/modules/outcomes/pg-store.ts) in
-- one transaction with its audit row. Only a handed-over Draft has one, and outcome_at is set exactly when outcome is.
-- outcome_note keeps the pasted reply or the user's note (at most 2000 characters). No new table, so RLS and the demo purge
-- are unchanged; drafts is not append-only (a "sent" outcome may later become replied, won or lost).

SET ROLE ap_migrator;

ALTER TABLE drafts ADD COLUMN outcome text CHECK (outcome IS NULL OR outcome IN ('sent', 'replied', 'clear_no', 'won', 'lost'));
ALTER TABLE drafts ADD COLUMN outcome_at timestamptz;
ALTER TABLE drafts ADD COLUMN outcome_note text CHECK (outcome_note IS NULL OR char_length(outcome_note) <= 2000);
ALTER TABLE drafts ADD CONSTRAINT drafts_outcome_recorded_check CHECK (
  (outcome IS NULL) = (outcome_at IS NULL)
  AND (outcome IS NULL OR status = 'handed_over')
  AND (outcome_note IS NULL OR outcome IS NOT NULL)
);

RESET ROLE;
