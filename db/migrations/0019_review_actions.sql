-- 0019: Review_Queue decisions (task 17.4, AC-R7.1 to AC-R7.4) and card review before the photo is dropped (task 21.1,
-- AC-R4.5, AC-R34.13). Forward-only. No new table, so purge_demo_workspace needs no change.
-- review_items: a decided item keeps its row with the decision, who made it and when; the page lists open items only.
-- 'possible_duplicate' rows record the decision on an identity proposal (source_ref holds the proposal id), so a rejected
-- proposal stays hidden after identity resolution runs again.
-- facts: status is proposed, confirmed or rejected. An edit keeps the first extracted value in original_value.
-- captures: card holds the extracted card with each field's image region, so the review screen can highlight it. The photo
-- is now kept after a card is read and dropped when a member confirms the card (reviewed_at set, image NULL).

SET ROLE ap_migrator;

ALTER TABLE review_items DROP CONSTRAINT review_items_reason_check;
ALTER TABLE review_items ADD CONSTRAINT review_items_reason_check
  CHECK (reason IN ('low_confidence', 'flagged_source', 'extraction_refused', 'possible_duplicate'));
ALTER TABLE review_items ADD COLUMN resolution text
  CHECK (resolution IS NULL OR resolution IN ('confirmed', 'edited', 'rejected', 'merged'));
ALTER TABLE review_items ADD COLUMN resolved_at timestamptz;
ALTER TABLE review_items ADD COLUMN resolved_by uuid REFERENCES members (id);
CREATE INDEX review_items_open_idx ON review_items (workspace_id, created_at) WHERE resolution IS NULL;

ALTER TABLE facts ADD CONSTRAINT facts_status_check CHECK (status IN ('proposed', 'confirmed', 'rejected'));
ALTER TABLE facts ADD COLUMN original_value jsonb;

ALTER TABLE captures ADD COLUMN card jsonb;
ALTER TABLE captures ADD COLUMN reviewed_at timestamptz;
ALTER TABLE captures ADD COLUMN reviewed_by uuid REFERENCES members (id);

RESET ROLE;
