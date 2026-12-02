// Toast bus and modal rules (task 15.2): CR1-R18.3, CR1-R18.4.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_TOAST_QUEUE,
  TOAST_EVENT,
  TOAST_MAX_CHARS,
  TOAST_MS,
  TOAST_QUEUE_MAX,
  advanceToast,
  emitToast,
  enqueueToast,
  onToast,
  toast,
  toastText,
} from "../../src/platform/ui/toast-bus.ts";
import { dialogStep, focusReturnTarget, isVeilClick } from "../../src/platform/ui/modal-model.ts";

test("a toast stays up for 2.6 seconds (CR1-R18.4)", () => {
  assert.equal(TOAST_MS, 2600);
});

test("toast text is trimmed, whitespace collapsed, long text cut at a word; blank or non-string gives no toast", () => {
  assert.equal(toastText("  Saved \n to  drafts "), "Saved to drafts");
  for (const bad of ["", "   ", null, undefined, 42, { message: "x" }]) assert.equal(toastText(bad), null, String(bad));
  const long = toastText("word ".repeat(80));
  assert.ok(long !== null && long.length <= TOAST_MAX_CHARS, String(long?.length));
  assert.ok(long?.endsWith("word…"));
  const unbroken = toastText("x".repeat(400));
  assert.equal(unbroken?.length, TOAST_MAX_CHARS);
});

test("emitToast fires one aptoast event with the cleaned message; onToast hands over the text and unsubscribes", () => {
  const target = new EventTarget();
  const seen: string[] = [];
  const raw: unknown[] = [];
  target.addEventListener(TOAST_EVENT, (e) => raw.push((e as CustomEvent).detail));
  const off = onToast(target, (t) => seen.push(t));
  assert.equal(emitToast(target, "  Copied  "), true);
  assert.equal(emitToast(target, "   "), false);
  assert.deepEqual(raw, [{ message: "Copied" }]);
  assert.deepEqual(seen, ["Copied"]);
  off();
  emitToast(target, "Later");
  assert.deepEqual(seen, ["Copied"]);
});

test("onToast ignores events with no usable message, so any script firing aptoast cannot inject markup or blanks", () => {
  const target = new EventTarget();
  const seen: string[] = [];
  onToast(target, (t) => seen.push(t));
  target.dispatchEvent(new Event(TOAST_EVENT));
  target.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: null }));
  target.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: { message: 7 } }));
  target.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: { message: "<b>Hi</b>" } }));
  // The text is passed on as text; the Toaster renders it as a React text node, never as HTML.
  assert.deepEqual(seen, ["<b>Hi</b>"]);
});

test("toast() does nothing on the server, where there is no window", () => {
  assert.equal(typeof window, "undefined");
  assert.equal(toast("Saved"), false);
});

test("one message shows at a time: the next waits, and each gets a new id", () => {
  let q = enqueueToast(EMPTY_TOAST_QUEUE, "A");
  assert.deepEqual(q.current, { id: 1, text: "A" });
  q = enqueueToast(q, "B");
  q = enqueueToast(q, "C");
  assert.equal(q.current?.text, "A");
  assert.deepEqual(q.waiting.map((t) => t.text), ["B", "C"]);
  q = advanceToast(q);
  assert.deepEqual(q.current, { id: 2, text: "B" });
  q = advanceToast(q);
  q = advanceToast(q);
  assert.equal(q.current, null);
  assert.deepEqual(q.waiting, []);
  // The same text later is a new message with a new id, so the timer and slide-in restart.
  q = enqueueToast(q, "A");
  assert.equal(q.current?.text, "A");
  assert.ok((q.current?.id ?? 0) > 1);
});

test("a repeat of the last message is dropped, and at most three wait (the oldest waiting go first)", () => {
  let q = enqueueToast(EMPTY_TOAST_QUEUE, "Saved");
  assert.equal(enqueueToast(q, "Saved"), q);
  q = enqueueToast(q, "One");
  assert.equal(enqueueToast(q, "One"), q);
  for (const t of ["Two", "Three", "Four"]) q = enqueueToast(q, t);
  assert.equal(q.waiting.length, TOAST_QUEUE_MAX);
  assert.deepEqual(q.waiting.map((t) => t.text), ["Two", "Three", "Four"]);
  assert.equal(q.current?.text, "Saved");
});

test("the dialog is shown or closed only when the prop and the element differ", () => {
  assert.equal(dialogStep(true, false), "show");
  assert.equal(dialogStep(false, true), "close");
  assert.equal(dialogStep(true, true), "none");
  assert.equal(dialogStep(false, false), "none");
});

test("a click on the dialog element itself is a click on the veil; a click inside the panel is not", () => {
  const dialog = {};
  assert.equal(isVeilClick(dialog, dialog), true);
  assert.equal(isVeilClick({}, dialog), false);
  assert.equal(isVeilClick(null, null), false);
});

test("focus goes back to the opener when it is still in the page, else to the main region (CR1-R18.3)", () => {
  const el = (isConnected: boolean) => ({ isConnected, focus: () => undefined });
  const opener = el(true);
  const main = el(true);
  assert.equal(focusReturnTarget(opener, main), opener);
  assert.equal(focusReturnTarget(el(false), main), main);
  assert.equal(focusReturnTarget(null, main), main);
  assert.equal(focusReturnTarget(el(false), el(false)), null);
  assert.equal(focusReturnTarget(null, null), null);
});
