-- 0048: card photos and voice notes in S3 instead of Postgres (CR-02 task W3-L3; CR2-R37.1; CR-D10, OD-G option A).
-- Forward-only. Z0 assigns this spare number (design.md "Migration slots"); the zone that asked for it is ZL (worktree zl2).
--   * captures.image_key and captures.audio_key: the S3 key of a card photo or voice note the browser uploaded straight to the
--     bucket (src/platform/storage/direct-upload.ts), `raw/<workspace id>/card_photo/<id>` or `raw/<workspace id>/voice_note/<id>`.
--     The key's workspace part must be the row's own workspace. A row holds the bytes (image, audio: the path without S3, kept
--     for local development, tests and e2e) or a key, never both. image_bytes and audio_bytes are the object's size, as S3
--     reported it, for the plan's storage count; image_type and audio_type are still set from the sniffed first bytes.
--   * The 0033 constraints that read image or audio now read "image or image_key" and "audio or audio_key", so a badge capture
--     still has no photo and a minor's capture still has no voice note, whichever way it was stored.
--   * captures_drop_upload (BEFORE UPDATE OR DELETE, runs as the caller): every place that drops a photo or a recording sets
--     image_type or audio_type to NULL (card confirm, nameless review, the 7-day photo purge, the voice job). When a row with a
--     key does that, or is deleted, the trigger clears the key and enqueues a storage_delete job for it in the same transaction,
--     so the object is deleted from S3 once the change commits (src/platform/storage/delete-job.ts). It enqueues only when the
--     caller may insert jobs and the row is the caller's own workspace (app.workspace_id); otherwise (a definer function such as
--     erase_person or purge_demo_workspace) the bucket's raw/ lifecycle rule deletes the object within 7 days of its upload.
--   * No new table, so purge_demo_workspace and ops_storage_bytes are not replaced; no new SECURITY DEFINER function.

SET ROLE ap_migrator;

ALTER TABLE captures
  ADD COLUMN image_key text,
  ADD COLUMN image_bytes integer CHECK (image_bytes IS NULL OR image_bytes BETWEEN 1 AND 10485760),
  ADD COLUMN audio_key text,
  ADD COLUMN audio_bytes integer CHECK (audio_bytes IS NULL OR audio_bytes BETWEEN 1 AND 5242880);

ALTER TABLE captures ADD CONSTRAINT captures_image_key_shape CHECK (
  image_key IS NULL OR (image_key ~ '^raw/[0-9a-f-]{36}/card_photo/[0-9a-f-]{36}$' AND split_part(image_key, '/', 2) = workspace_id::text)
);
ALTER TABLE captures ADD CONSTRAINT captures_audio_key_shape CHECK (
  audio_key IS NULL OR (audio_key ~ '^raw/[0-9a-f-]{36}/voice_note/[0-9a-f-]{36}$' AND split_part(audio_key, '/', 2) = workspace_id::text)
);
ALTER TABLE captures ADD CONSTRAINT captures_one_image CHECK (image IS NULL OR image_key IS NULL);
ALTER TABLE captures ADD CONSTRAINT captures_one_audio CHECK (audio IS NULL OR audio_key IS NULL);
ALTER TABLE captures ADD CONSTRAINT captures_image_key_typed CHECK ((image_key IS NULL) = (image_bytes IS NULL) AND (image_key IS NULL OR image_type IS NOT NULL));
ALTER TABLE captures ADD CONSTRAINT captures_audio_key_sized CHECK ((audio_key IS NULL) = (audio_bytes IS NULL));

ALTER TABLE captures DROP CONSTRAINT captures_badge_no_photo;
ALTER TABLE captures ADD CONSTRAINT captures_badge_no_photo CHECK (source <> 'badge_qr' OR (image IS NULL AND image_key IS NULL));
ALTER TABLE captures DROP CONSTRAINT captures_audio_typed;
ALTER TABLE captures ADD CONSTRAINT captures_audio_typed CHECK ((audio IS NULL AND audio_key IS NULL) = (audio_type IS NULL));
ALTER TABLE captures DROP CONSTRAINT captures_audio_waiting;
ALTER TABLE captures ADD CONSTRAINT captures_audio_waiting CHECK ((audio IS NULL AND audio_key IS NULL) OR voice_status = 'waiting');
ALTER TABLE captures DROP CONSTRAINT captures_audio_not_minor;
ALTER TABLE captures ADD CONSTRAINT captures_audio_not_minor CHECK ((audio IS NULL AND audio_key IS NULL) OR adult IS DISTINCT FROM false);

CREATE FUNCTION captures_drop_upload() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_keys text[] := '{}';
  v_key text;
  v_row captures;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_row := OLD;
    IF OLD.image_key IS NOT NULL THEN v_keys := v_keys || OLD.image_key; END IF;
    IF OLD.audio_key IS NOT NULL THEN v_keys := v_keys || OLD.audio_key; END IF;
  ELSE
    v_row := NEW;
    IF OLD.image_key IS NOT NULL AND NEW.image_type IS NULL THEN
      v_keys := v_keys || OLD.image_key;
      NEW.image_key := NULL;
      NEW.image_bytes := NULL;
    END IF;
    IF OLD.audio_key IS NOT NULL AND NEW.audio_type IS NULL THEN
      v_keys := v_keys || OLD.audio_key;
      NEW.audio_key := NULL;
      NEW.audio_bytes := NULL;
    END IF;
  END IF;
  IF array_length(v_keys, 1) IS NOT NULL
     AND has_table_privilege('public.jobs', 'INSERT')
     AND current_setting('app.workspace_id', true) = v_row.workspace_id::text THEN
    FOREACH v_key IN ARRAY v_keys LOOP
      INSERT INTO public.jobs (workspace_id, queue, payload, idempotency_key)
      VALUES (v_row.workspace_id, 'storage_delete', jsonb_build_object('key', v_key), 'storage_delete:' || v_key)
      ON CONFLICT (workspace_id, queue, idempotency_key) DO NOTHING;
    END LOOP;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER captures_drop_upload BEFORE UPDATE OR DELETE ON captures FOR EACH ROW EXECUTE FUNCTION captures_drop_upload();

RESET ROLE;
