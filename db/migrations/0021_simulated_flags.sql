-- 0021: which AI-made values a Simulator port wrote (CR1-R14.1, AC-R34.15, AC-R13.1). Forward-only; adds columns only.
-- The writer sets each flag from the port that answered (AiTextPort.kind, through runWithOrigin in src/platform/ai-gateway),
-- never from AI_MODE alone: AI_MODE=live can still run the Simulator in Sandbox_Mode or without credentials.
--   drafts.simulated: the draft text came from a Simulator (a capture follow-up is Simulated too when its card was read by the
--     Vision Simulator). Text a person wrote reads false.
--   facts.simulated: an extracted fact came from a Simulator. Facts read by fixed rules and identity facts read false; a
--     promise_due fact inherits the flag of its promise.
--   opportunities.stall_reason_simulated: the stored stall reason came from a Simulator (the daily revival job, or the
--     Simulator-consistent reading a demo copy is seeded with).
-- Existing rows keep false. No new table, so RLS is unchanged; drafts, facts and opportunities are not append-only.

SET ROLE ap_migrator;

ALTER TABLE drafts ADD COLUMN simulated boolean NOT NULL DEFAULT false;
ALTER TABLE facts ADD COLUMN simulated boolean NOT NULL DEFAULT false;
ALTER TABLE opportunities ADD COLUMN stall_reason_simulated boolean NOT NULL DEFAULT false;

RESET ROLE;
