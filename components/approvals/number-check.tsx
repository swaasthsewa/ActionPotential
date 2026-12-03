"use client";
// The Approval desk's live number check (CR-01 task 29.1; CR1-R38.2, page spec D4 "Draft textarea"). Two small islands on
// server-rendered forms that work without script:
//   - NumberCheckedBody is the edit form's textarea. 400 ms after the last key it posts the text to /api/drafts/check (the
//     server's draft guard against the draft's own sources) and shows the answer in an aria-live line under the box. While a
//     number is ungrounded it disables Save and tells the Approve button of the same draft, through a window event.
//   - ApproveButton is the Approve form's button. It is disabled while the stored text or the text being edited has a number no
//     source holds, with the reason beside it.
// Without script the server-drawn line is the check of the stored text, and the DraftService refuses an ungrounded Approve or
// Save, so nothing depends on this code. The answer's text is shown as text, never as HTML.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CHECK_DEBOUNCE_MS, CHECK_ERRORS, type CheckTone } from "../../src/views/draft-number-check-client.ts";

const EVENT = "ap:draft-numbers";

interface NumbersDetail {
  draftId: string;
  ok: boolean;
  message: string;
}

export interface NumberLine {
  ok: boolean;
  tone: CheckTone;
  message: string;
}

const announce = (detail: NumbersDetail): void => {
  window.dispatchEvent(new CustomEvent<NumbersDetail>(EVENT, { detail }));
};

/** The answer of /api/drafts/check, or null when it is not one (signed out, rate limited, a proxy page). */
function answerOf(v: unknown): { ok: boolean; message: string } | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.ok !== "boolean" || typeof o.message !== "string" || !Array.isArray(o.missing)) return null;
  return { ok: o.ok, message: o.message };
}

export function NumberCheckedBody({ draftId, defaultValue, initial, maxLength }: { draftId: string; defaultValue: string; initial: NumberLine; maxLength: number }) {
  const [line, setLine] = useState<NumberLine & { pending?: boolean }>(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const seq = useRef(0);
  const lineId = `numbers-${draftId}`;

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      inFlight.current?.abort();
    },
    [],
  );

  const check = (text: string): void => {
    const mine = ++seq.current;
    inFlight.current?.abort();
    const ctl = new AbortController();
    inFlight.current = ctl;
    fetch("/api/drafts/check", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draftId, body: text }),
      signal: ctl.signal,
    })
      .then(async (res) => {
        const a = answerOf(await res.json().catch(() => null));
        if (mine !== seq.current) return;
        if (res.status === 200 && a) {
          setLine({ ok: a.ok, tone: a.ok ? "leaf" : "coral", message: a.message });
          announce({ draftId, ok: a.ok, message: a.message });
        } else {
          // Not blocking: the server still checks on Approve and Save.
          setLine({ ok: true, tone: "leaf", message: res.status === 429 ? CHECK_ERRORS.rate_limited : CHECK_ERRORS.unavailable, pending: true });
          announce({ draftId, ok: true, message: "" });
        }
      })
      .catch((e: unknown) => {
        if (mine !== seq.current || (e instanceof DOMException && e.name === "AbortError")) return;
        setLine({ ok: true, tone: "leaf", message: CHECK_ERRORS.unavailable, pending: true });
        announce({ draftId, ok: true, message: "" });
      });
  };

  const onInput = (e: FormEvent<HTMLTextAreaElement>): void => {
    const text = e.currentTarget.value;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => check(text), CHECK_DEBOUNCE_MS);
  };

  return (
    <>
      <label>
        Message
        <textarea name="body" defaultValue={defaultValue} required maxLength={maxLength} rows={8} aria-describedby={lineId} onInput={onInput} />
      </label>
      <p id={lineId} className={`desk-numbers ${line.pending ? "muted" : line.tone}`} aria-live="polite">
        {line.message}
      </p>
      <button type="submit" name="action" value="edit" disabled={!line.ok} aria-describedby={!line.ok ? lineId : undefined}>
        Save changes
      </button>
    </>
  );
}

export function ApproveButton({ draftId, stored }: { draftId: string; stored: NumberLine }) {
  const [live, setLive] = useState<NumbersDetail | null>(null);
  useEffect(() => {
    const on = (e: Event): void => {
      const d = (e as CustomEvent<NumbersDetail>).detail;
      if (d?.draftId === draftId) setLive(d);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [draftId]);
  // The stored text decides first: approving it is what the button does. Then the text being edited, so Approve is not
  // pressed while the box shows an ungrounded number.
  const reason = !stored.ok ? stored.message : live && !live.ok ? live.message : null;
  const noteId = `approve-note-${draftId}`;
  return (
    <>
      {/* CR2-R19.3: A approves on the desk (desk-keys.tsx); aria-keyshortcuts lets a screen reader announce it. */}
      <button type="submit" name="action" value="approve" disabled={reason !== null} aria-describedby={reason !== null ? noteId : undefined} aria-keyshortcuts="A">
        Approve
      </button>
      {reason !== null ? (
        <p id={noteId} className="desk-numbers coral">
          {reason}
        </p>
      ) : null}
    </>
  );
}
