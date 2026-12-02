-- 0030: capture timing for Expo Mode (CR-01 task 40.1; CR1-R43.2, CR1-R43.3, OD-S = A). Forward-only.
-- captures.started_at: when the phone's capture screen opened, or when the previous capture on it was saved.
-- captures.saved_at: when the phone saved this capture (to its own queue, online or offline).
-- Both come from the phone and are checked by the sync (src/views/capture-timing.ts): a pair that does not parse, runs
-- backwards or spans more than 10 minutes is stored as two NULLs. The constraint below holds the same rule, so the median
-- capture time on /events/[id] and the Expo Mode button label only ever read plausible pairs.
-- No new table, so RLS, the demo purge and the erasure function need no change (erase_person deletes the capture rows).

SET ROLE ap_migrator;

ALTER TABLE captures ADD COLUMN started_at timestamptz;
ALTER TABLE captures ADD COLUMN saved_at timestamptz;
ALTER TABLE captures ADD CONSTRAINT captures_timing_check CHECK (
  (started_at IS NULL AND saved_at IS NULL)
  OR (started_at IS NOT NULL AND saved_at IS NOT NULL AND saved_at >= started_at AND saved_at - started_at <= interval '10 minutes')
);

-- The Expo Mode button reads the workspace's last 20 timed captures, newest first.
CREATE INDEX captures_timed_idx ON captures (workspace_id, saved_at DESC) WHERE saved_at IS NOT NULL;

RESET ROLE;
