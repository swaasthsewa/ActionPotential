-- 0033: Expo Mode capture modes, badge QR and voice notes (CR-01 tasks 50.2 and 50.3; original tasks 47 and 48; CR1-R44.2,
-- AC-R3.3c, AC-R3.6, AC-R28.6b, AC-R38.8). Forward-only. No new table, so RLS, the demo purge and the erasure function need no
-- change (erase_person deletes the capture rows).
--   * captures.source: how the card's details were taken. 'card_photo' (the photo is read, as before) or 'badge_qr' (the
--     details come from the vCard or MECARD in the visitor's badge QR, read on the phone and parsed again by the sync). A badge
--     capture keeps no photo: none is needed, as no AI reads it.
--   * captures.badge: the badge's parsed contact (src/modules/cards/badge-qr.ts) until the capture job turns it into the card;
--     the job then sets it to NULL, so the details live in captures.card and captures.fields only, as for a photo.
--   * captures.audio and audio_type: the voice note recording, kept only until the capture_voice Worker job ends. The job
--     deletes it in a `finally`, whatever the outcome (AC-R28.6b). At most 5 MB (MAX_AUDIO_BYTES).
--   * captures.voice_status: what became of the voice note: waiting (the recording is here), done (its text is the note),
--     empty, failed, refused or not_set_up. NULL when no voice note was recorded. A recording exists only while waiting.
--   * captures.note_simulated: the note's text came from the speech Simulator (CR1-R14.1), so it is labelled Simulated.
-- A minor at a college fair gets no voice note (AC-R38.8): a capture with adult = false can hold no recording.

SET ROLE ap_migrator;

ALTER TABLE captures ADD COLUMN source text NOT NULL DEFAULT 'card_photo' CHECK (source IN ('card_photo', 'badge_qr'));
ALTER TABLE captures ADD COLUMN badge jsonb CHECK (badge IS NULL OR (jsonb_typeof(badge) = 'object' AND octet_length(badge::text) <= 8192));
ALTER TABLE captures ADD COLUMN audio bytea CHECK (audio IS NULL OR octet_length(audio) BETWEEN 1 AND 5242880);
ALTER TABLE captures ADD COLUMN audio_type text CHECK (audio_type IS NULL OR audio_type IN ('webm', 'ogg', 'mp4'));
ALTER TABLE captures ADD COLUMN voice_status text CHECK (voice_status IS NULL OR voice_status IN ('waiting', 'done', 'empty', 'failed', 'refused', 'not_set_up'));
ALTER TABLE captures ADD COLUMN note_simulated boolean NOT NULL DEFAULT false;

ALTER TABLE captures ADD CONSTRAINT captures_badge_source CHECK (badge IS NULL OR source = 'badge_qr');
ALTER TABLE captures ADD CONSTRAINT captures_badge_no_photo CHECK (source <> 'badge_qr' OR image IS NULL);
ALTER TABLE captures ADD CONSTRAINT captures_audio_typed CHECK ((audio IS NULL) = (audio_type IS NULL));
ALTER TABLE captures ADD CONSTRAINT captures_audio_waiting CHECK (audio IS NULL OR voice_status = 'waiting');
ALTER TABLE captures ADD CONSTRAINT captures_audio_not_minor CHECK (audio IS NULL OR adult IS DISTINCT FROM false);

RESET ROLE;
