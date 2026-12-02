"use client";
// "Copy weekly team brief" on Today (CR1-R29.3). The brief is built on the server (weeklyBrief in src/views/today.ts) and
// rendered into the button's data-brief attribute. A click copies it and confirms with a toast; when the browser refuses
// the clipboard, a Modal shows the text in a read-only, pre-selected box so the user can copy it by hand. The text is only
// ever a React text node or a textarea value, never HTML. The button has the id the command palette (CR-01 task 46.1) presses
// on Today and links to from other pages (/#weekly-brief); arriving by that link puts focus on it, one Enter from the copy.
import { useEffect, useRef, useState } from "react";
import { Modal } from "../shell/modal.tsx";
import { toast } from "../../src/platform/ui/toast-bus.ts";
import { copyText } from "../../src/platform/ui/clipboard.ts";
import { BRIEF_BUTTON_ID } from "../../src/views/palette.ts";

const BRIEF_COPIED = "Copied the weekly brief";

export function CopyBriefButton({ brief }: { brief: string }) {
  const [manual, setManual] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (window.location.hash === `#${BRIEF_BUTTON_ID}`) button.current?.focus();
  }, []);

  // Runs after the Modal has opened its dialog (child effects run first), so the box can take focus and select its text.
  useEffect(() => {
    if (!manual) return;
    box.current?.focus();
    box.current?.select();
  }, [manual]);

  return (
    <>
      <button
        ref={button}
        id={BRIEF_BUTTON_ID}
        type="button"
        className="btn line"
        data-brief={brief}
        onClick={async (e) => {
          const text = e.currentTarget.dataset.brief ?? "";
          if (await copyText(text, typeof navigator === "undefined" ? undefined : navigator.clipboard)) toast(BRIEF_COPIED);
          else setManual(true);
        }}
      >
        Copy weekly team brief
      </button>
      <Modal open={manual} onClose={() => setManual(false)} title="Weekly team brief">
        <p className="muted">This browser did not allow copying, so select the text below and copy it yourself.</p>
        <div className="field today-brief-field">
          <label htmlFor="today-brief-text">Brief text</label>
          <textarea id="today-brief-text" ref={box} readOnly rows={7} value={brief} />
        </div>
      </Modal>
    </>
  );
}
