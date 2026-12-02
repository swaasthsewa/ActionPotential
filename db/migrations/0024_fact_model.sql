-- 0024: which AI purpose and model wrote a Fact (CR1-R35.3, CR-01 task 25.1). Forward-only; adds columns only.
-- facts.ai_purpose is the Gateway purpose that answered (chat_extract, email_extract, card_extract), and facts.ai_model the
-- model id the text port reported (a Bedrock model id, or "simulator" for the Text Simulator). Both are set by the extraction
-- pipeline from the Gateway result (runWithOrigin in src/platform/ai-gateway) for the model's own facts. Facts read by fixed
-- rules (an email or phone read from a header line), identity facts and seeded facts keep NULL: the Audit lens shows NULL as
-- "Read by a fixed rule". A promise_due row keeps NULL too; the Audit lens reads it with the promise it was worked out from.
-- Existing rows keep NULL. No new table, so RLS and the demo purge are unchanged;
-- facts is not append-only.

SET ROLE ap_migrator;

ALTER TABLE facts ADD COLUMN ai_purpose text CHECK (ai_purpose IS NULL OR char_length(ai_purpose) BETWEEN 1 AND 64);
ALTER TABLE facts ADD COLUMN ai_model text CHECK (ai_model IS NULL OR char_length(ai_model) BETWEEN 1 AND 200);

RESET ROLE;
