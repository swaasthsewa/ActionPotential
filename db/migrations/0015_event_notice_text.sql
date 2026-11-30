-- 0015: the notice text shown for an Event (task 15.1, AC-R2.1a). Forward-only.
-- notice_version (0003) names the text; this column keeps the words themselves, so the Visitor_Form, the booth poster and the
-- Receipt_Page keep showing what was shown when the Event was created, even after the Workspace default changes.
-- events already has forced RLS and ap_app already has its grants, so no policy or grant changes.

SET ROLE ap_migrator;

ALTER TABLE events ADD COLUMN notice_text text CHECK (notice_text IS NULL OR char_length(notice_text) <= 2000);

RESET ROLE;
