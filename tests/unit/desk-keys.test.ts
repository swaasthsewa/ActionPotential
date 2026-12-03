// CR2-R19.3 (W2-B6): the Approval desk's keyboard shortcuts (components/approvals/desk-keys-model.ts). J and K move between
// drafts, A approves, E edits, S skips; nothing acts while focus is in a text field, a textarea, a select, contenteditable, an
// ARIA widget that uses letters or an open dialog, nor with a modifier key, an input method composing, a repeat or a key another
// handler took. The island listens on the desk's container only (checked in its source), never on window or document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DESK_KEYS_HINT,
  DESK_KEY_WORDS,
  DESK_SHORTCUTS,
  deskCommand,
  deskStep,
  isTypingTarget,
  moveTo,
  shortcutFor,
  type DeskKeyEvent,
  type KeyTarget,
} from "../../components/approvals/desk-keys-model.ts";
import { checkText } from "../../scripts/check-copy.ts";

const BUTTON: KeyTarget = { tagName: "BUTTON" };
const key = (k: string, over: Partial<DeskKeyEvent> = {}): DeskKeyEvent => ({ key: k, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, target: BUTTON, ...over });

test("J, K, A, E and S map to next, previous, approve, edit and skip, in either case", () => {
  assert.deepEqual(DESK_SHORTCUTS.map((s) => [s.key, s.command]), [["J", "next"], ["K", "previous"], ["A", "approve"], ["E", "edit"], ["S", "skip"]]);
  for (const s of DESK_SHORTCUTS) {
    assert.equal(deskCommand(key(s.key.toLowerCase())), s.command);
    assert.equal(deskCommand(key(s.key, { target: { tagName: "LI" } })), s.command, "upper case without Shift (Caps Lock)");
  }
  for (const k of ["x", "Enter", " ", "Tab", "ArrowDown", "Escape", "j ", ""]) assert.equal(deskCommand(key(k)), null, JSON.stringify(k));
  assert.equal(deskCommand(key("j", { target: null })), "next", "focus on the container itself");
});

test("no key acts with a modifier held, while composing, on a repeat, or after another handler took it", () => {
  for (const m of ["altKey", "ctrlKey", "metaKey", "shiftKey"] as const) assert.equal(deskCommand(key("a", { [m]: true })), null, m);
  assert.equal(deskCommand(key("a", { isComposing: true })), null);
  assert.equal(deskCommand(key("j", { repeat: true })), null);
  assert.equal(deskCommand(key("s", { defaultPrevented: true })), null);
});

test("no key acts while focus is in a text field, textarea, select, contenteditable, a letter-using widget or an open dialog", () => {
  const typing: KeyTarget[] = [
    { tagName: "INPUT", type: "" },
    { tagName: "INPUT", type: "text" },
    { tagName: "INPUT", type: "search" },
    { tagName: "INPUT", type: "email" },
    { tagName: "INPUT", type: "date" },
    { tagName: "INPUT", type: "number" },
    { tagName: "textarea" },
    { tagName: "SELECT" },
    { tagName: "DIV", isContentEditable: true },
    { tagName: "DIV", role: "textbox" },
    { tagName: "UL", role: "listbox" },
    { tagName: "DIV", role: "combobox" },
    { tagName: "DIV", role: "menu" },
    { tagName: "DIV", role: "grid" },
    { tagName: "BUTTON", inDialog: true },
  ];
  for (const t of typing) {
    assert.equal(isTypingTarget(t), true, JSON.stringify(t));
    for (const s of DESK_SHORTCUTS) assert.equal(deskCommand(key(s.key.toLowerCase(), { target: t })), null, `${s.key} on ${JSON.stringify(t)}`);
  }
  const free: KeyTarget[] = [BUTTON, { tagName: "A" }, { tagName: "SUMMARY" }, { tagName: "LI" }, { tagName: "INPUT", type: "radio" }, { tagName: "INPUT", type: "checkbox" }, { tagName: "INPUT", type: "submit" }, { tagName: "DIV", role: "group" }];
  for (const t of free) assert.equal(isTypingTarget(t), false, JSON.stringify(t));
  assert.equal(isTypingTarget(null), false);
});

test("J and K move one draft at a time and stop at the ends; from no draft J goes to the first and K to the last", () => {
  assert.equal(moveTo(-1, 3, "next"), 0);
  assert.equal(moveTo(-1, 3, "previous"), 2);
  assert.equal(moveTo(0, 3, "next"), 1);
  assert.equal(moveTo(2, 3, "next"), 2);
  assert.equal(moveTo(0, 3, "previous"), 0);
  assert.equal(moveTo(1, 3, "previous"), 0);
  assert.equal(moveTo(5, 3, "next"), 0, "a stale index starts again");
  assert.equal(moveTo(0, 0, "next"), -1);
});

test("deskStep: move, press the draft's own button, or say why nothing happened", () => {
  const all = { approve: true, edit: true, skip: true };
  assert.deepEqual(deskStep("next", -1, 2, null), { kind: "focus", index: 0, words: null });
  assert.deepEqual(deskStep("next", 1, 2, all), { kind: "focus", index: 1, words: DESK_KEY_WORDS.last });
  assert.deepEqual(deskStep("previous", 0, 2, all), { kind: "focus", index: 0, words: DESK_KEY_WORDS.first });
  assert.deepEqual(deskStep("next", -1, 0, null), { kind: "say", words: DESK_KEY_WORDS.noDraft });
  for (const c of ["approve", "edit", "skip"] as const) {
    assert.deepEqual(deskStep(c, 0, 2, all), { kind: "press", command: c });
    assert.deepEqual(deskStep(c, 0, 2, { ...all, [c]: false }), { kind: "say", words: DESK_KEY_WORDS.cannot[c] }, `a draft that cannot ${c}`);
    assert.deepEqual(deskStep(c, -1, 2, null), { kind: "say", words: DESK_KEY_WORDS.noDraft }, "nothing acts before a draft has focus");
  }
});

test("the hint and the list are plain words; each button names its key for screen readers", () => {
  assert.match(DESK_KEYS_HINT, /J and K move between drafts, A approves, E edits, S skips/);
  assert.deepEqual([shortcutFor("approve"), shortcutFor("edit"), shortcutFor("skip"), shortcutFor("next"), shortcutFor("previous")], ["A", "E", "S", "J", "K"]);
  const words = [DESK_KEYS_HINT, ...DESK_SHORTCUTS.map((s) => s.words), DESK_KEY_WORDS.noDraft, DESK_KEY_WORDS.first, DESK_KEY_WORDS.last, ...Object.values(DESK_KEY_WORDS.cannot)];
  assert.deepEqual(checkText("desk-keys-model.ts", words.join("\n")), []);
  for (const w of words) assert.ok(!w.includes("!"), w);
});

test("the island listens on its own container, never on window or document, and the page marks cards and actions", () => {
  const island = readFileSync(new URL("../../components/approvals/desk-keys.tsx", import.meta.url), "utf8");
  assert.match(island, /onKeyDown=\{onKeyDown\}/);
  assert.doesNotMatch(island, /(window|document)\.addEventListener/);
  const page = readFileSync(new URL("../../app/approvals/page.tsx", import.meta.url), "utf8");
  assert.match(page, /<AppPage\s/);
  assert.match(page, /data-desk-card="" tabIndex=\{-1\}/);
  assert.match(page, /data-desk-edit=""/);
  assert.match(page, /aria-keyshortcuts=\{shortcutFor\("skip"\)\}/);
  assert.match(readFileSync(new URL("../../components/approvals/number-check.tsx", import.meta.url), "utf8"), /aria-keyshortcuts="A"/);
});
