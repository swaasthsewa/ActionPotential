-- 0009: insertion order for the pipeline stores. created_at is the transaction start time and pipeline ids are content hashes,
-- so ORDER BY created_at, id sorted rows saved by one job by hash. An identity column gives each row an ordinal at insert; an
-- upsert keeps it. Identity columns need only INSERT on the table, no sequence grant. Forward-only.

SET ROLE ap_migrator;

ALTER TABLE facts ADD COLUMN ord bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE review_items ADD COLUMN ord bigint GENERATED ALWAYS AS IDENTITY;

RESET ROLE;
