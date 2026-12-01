-- 0018: whether an interaction from the other side was a clear "no" (AC-R10.1, AC-R10.5). Forward-only.
-- NULL means it was not assessed. The revival store reads the newest inbound interaction of a Person: NULL there counts as a
-- clear no (fail closed), so only deals whose last reply was assessed and was not a no are listed, scored or drafted.
-- The importer that writes the interaction sets the value (isClearNo in src/modules/revival); nothing else writes it.

SET ROLE ap_migrator;

ALTER TABLE interactions ADD COLUMN clear_no boolean;

RESET ROLE;
