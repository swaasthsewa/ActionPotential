// The booth note after sync (CR-01 task 40.2): CR1-R15.2, CR-U08, AC-R3.7b. The form rules and the fixed flash texts of
// src/views/capture-note.ts, and the audit vocabulary for the new action.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAPTURE_NOTE_FLASH, captureNoteFlash, MAX_NOTE_CHARS, noteResultCode, parseCaptureNote } from "../../src/views/capture-note.ts";
import { ACTION_WORDS } from "../../src/views/admin-audit.ts";

test("a note is trimmed, an empty one clears it, and one over 1,000 characters is refused", () => {
  assert.deepEqual(parseCaptureNote("  Wants the 2027 catalogue \r\n"), { ok: true, note: "Wants the 2027 catalogue" });
  assert.deepEqual(parseCaptureNote("Line one\r\nLine two"), { ok: true, note: "Line one\nLine two" });
  assert.deepEqual(parseCaptureNote("   "), { ok: true, note: null });
  assert.deepEqual(parseCaptureNote(""), { ok: true, note: null });
  assert.deepEqual(parseCaptureNote("x".repeat(MAX_NOTE_CHARS)), { ok: true, note: "x".repeat(MAX_NOTE_CHARS) });
  assert.deepEqual(parseCaptureNote("x".repeat(MAX_NOTE_CHARS + 1)), { ok: false, code: "note_too_long" });
  assert.deepEqual(parseCaptureNote(null), { ok: false, code: "note_missing" });
  assert.deepEqual(parseCaptureNote(undefined), { ok: false, code: "note_missing" });
});

test("the page shows only the fixed text of a known code", () => {
  assert.equal(captureNoteFlash("saved")?.tone, "ok");
  assert.equal(captureNoteFlash("note_too_long")?.tone, "error");
  assert.equal(captureNoteFlash("<script>"), null);
  assert.equal(captureNoteFlash("constructor"), null, "inherited keys are not codes");
  assert.equal(captureNoteFlash(undefined), null);
  for (const { text } of Object.values(CAPTURE_NOTE_FLASH)) assert.ok(!text.includes("!"), text);
  for (const [code, f] of Object.entries(CAPTURE_NOTE_FLASH)) if (f.tone === "error") assert.match(f.text, /Nothing was changed/, code);
});

test("the redirect code names what happened", () => {
  assert.equal(noteResultCode("done", "x"), "saved");
  assert.equal(noteResultCode("done", null), "cleared");
  assert.equal(noteResultCode("same", "x"), "same");
});

test("the audit log names the new action in plain words", () => {
  assert.equal(ACTION_WORDS["capture.note_edit"], "Card note edited after sync");
});
