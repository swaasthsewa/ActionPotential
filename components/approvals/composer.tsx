"use client";
// The manual draft composer (CR-02 W2-B4; CR2-R19.1), a client island. Mounted by the desk's composer page
// (app/approvals/compose/page.tsx) and, from batch 2, by the person page (zone ZC, W2-C5).
//
// Props:
//   view   ComposerView (src/views/composer.ts), built on the server:
//            composerView(await loadComposeOptions(client, ctx, personId), { purposes: PURPOSE_LABELS, channels: CHANNEL_LABELS }, back)
//          with loadComposeOptions from src/modules/drafts/compose-options.ts and the labels from src/views/approvals.ts. `back`
//          is the page's own path: "/approvals", "/approvals/compose" or "/people/<id>" (anything else returns to the desk).
//          A null view (the person is not in the workspace) is the caller's to handle; render nothing or a not-found line.
//   error  Optional words for a `?error=compose_<code>` redirect: composeErrorMessage(code) from
//          src/modules/drafts/compose-form.ts. Shown as an alert above the form.
// After a Save the route answers 303 to `<back>?done=composed` (the composer page goes on to the desk); show
// composeNoticeMessage("composed") there. The component renders its own <section> with an h2, so place it under the page's h1.
//
// What it does: the purpose radios enable only the purposes the person has a basis for, and each disabled one names its reason
// (aria-describedby); the channel radios follow the chosen purpose; a subject box appears for email; the text is checked for
// numbers 400 ms after the last key through POST /api/drafts/check (the person's own sources and the Own_Identifiers), and Save
// is disabled while a number is in no source. The form is a real POST to /api/drafts/compose, so it works without script: the
// server refuses anything composeDraft refuses, with fixed words. Nothing is sent: a saved draft waits on the Approval desk.
import { useEffect, useId, useRef, useState } from "react";
import {
  CHECK_DEBOUNCE_MS,
  COMPOSER_CHECK,
  EMPTY_LINE,
  UNAVAILABLE_LINE,
  channelsFor,
  checkPayload,
  readCheckAnswer,
  saveState,
  selectChannel,
  selectPurpose,
  type ComposerLine,
  type ComposerSelection,
  type ComposerView,
} from "../../src/views/composer.ts";

export interface ComposerProps {
  view: ComposerView;
  error?: string | null;
}

export function Composer({ view, error }: ComposerProps) {
  const id = useId();
  const [sel, setSel] = useState<ComposerSelection | null>(view.initial);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [line, setLine] = useState<ComposerLine>(EMPTY_LINE);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const seq = useRef(0);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      inFlight.current?.abort();
    },
    [],
  );

  const check = (s: ComposerSelection, subj: string, text: string): void => {
    const mine = ++seq.current;
    inFlight.current?.abort();
    if (text.trim() === "" && subj.trim() === "") {
      setLine(EMPTY_LINE);
      return;
    }
    const ctl = new AbortController();
    inFlight.current = ctl;
    fetch(COMPOSER_CHECK, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(checkPayload(view.personId, s, subj, text)),
      signal: ctl.signal,
    })
      .then(async (res) => {
        const json: unknown = await res.json().catch(() => null);
        if (mine === seq.current) setLine(readCheckAnswer(res.status, json));
      })
      .catch((e: unknown) => {
        if (mine !== seq.current || (e instanceof DOMException && e.name === "AbortError")) return;
        setLine(UNAVAILABLE_LINE);
      });
  };

  const later = (s: ComposerSelection, subj: string, text: string): void => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => check(s, subj, text), CHECK_DEBOUNCE_MS);
  };

  const headingId = `${id}-h`;
  const lineId = `${id}-numbers`;
  const hintId = `${id}-hint`;
  const save = saveState(view, sel, line);

  return (
    <section className="card pad composer" id="draft-composer" aria-labelledby={headingId}>
      <h2 id={headingId}>{view.heading}</h2>
      <p className="muted">{view.sentence}</p>
      {error ? (
        <p className="app-error" role="alert">
          {error}
        </p>
      ) : null}
      {view.canCompose && sel ? (
        <form method="post" action={view.action} className="composer-form">
          <input type="hidden" name="personId" value={view.personId} />
          <input type="hidden" name="back" value={view.back} />
          <fieldset className="composer-choices">
            <legend>What is it for?</legend>
            {view.purposes.map((p) => {
              const inputId = `${id}-purpose-${p.purpose}`;
              const reasonId = `${inputId}-why`;
              return (
                <div className={`composer-choice${p.enabled ? "" : " is-closed"}`} key={p.purpose}>
                  <input
                    type="radio"
                    id={inputId}
                    name="purpose"
                    value={p.purpose}
                    checked={sel.purpose === p.purpose}
                    disabled={!p.enabled}
                    aria-describedby={p.reason ? reasonId : undefined}
                    onChange={() => {
                      const next = selectPurpose(view, sel, p.purpose);
                      setSel(next);
                      if (next.channel !== sel.channel) later(next, subject, body);
                    }}
                  />
                  <label htmlFor={inputId}>{p.label}</label>
                  {p.reason ? (
                    <p id={reasonId} className="small muted composer-reason">
                      {p.reason}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </fieldset>
          <fieldset className="composer-choices">
            <legend>Channel</legend>
            {channelsFor(view, sel.purpose).map((c) => {
              const inputId = `${id}-channel-${c.channel}`;
              const reasonId = `${inputId}-why`;
              return (
                <div className={`composer-choice${c.enabled ? "" : " is-closed"}`} key={c.channel}>
                  <input
                    type="radio"
                    id={inputId}
                    name="channel"
                    value={c.channel}
                    checked={sel.channel === c.channel}
                    disabled={!c.enabled}
                    aria-describedby={c.reason ? reasonId : undefined}
                    onChange={() => {
                      const next = selectChannel(view, sel, c.channel);
                      setSel(next);
                      later(next, subject, body);
                    }}
                  />
                  <label htmlFor={inputId}>{c.label}</label>
                  {c.reason ? (
                    <p id={reasonId} className="small muted composer-reason">
                      {c.reason}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </fieldset>
          {sel.channel === "email" ? (
            <div className="field">
              <label htmlFor={`${id}-subject`}>Subject</label>
              <input
                id={`${id}-subject`}
                name="subject"
                type="text"
                autoComplete="off"
                maxLength={view.maxSubject}
                value={subject}
                onChange={(e) => {
                  setSubject(e.currentTarget.value);
                  later(sel, e.currentTarget.value, body);
                }}
              />
            </div>
          ) : null}
          <div className="field">
            <label htmlFor={`${id}-body`}>Message</label>
            <p id={hintId} className="small muted">
              Write it as you would send it. ActionPotential adds your business name and their receipt link, where they can stop
              messages. Numbers must come from what they told you or from your own business details.
            </p>
            <textarea
              id={`${id}-body`}
              name="body"
              required
              maxLength={view.maxBody}
              rows={8}
              value={body}
              aria-describedby={`${hintId} ${lineId}`}
              onChange={(e) => {
                setBody(e.currentTarget.value);
                later(sel, subject, e.currentTarget.value);
              }}
            />
          </div>
          <p id={lineId} className={`desk-numbers ${line.pending ? "muted" : line.tone}`} aria-live="polite">
            {line.message}
          </p>
          <div className="composer-actions">
            <button type="submit" className="btn primary" disabled={save.disabled} aria-describedby={save.reason ? lineId : undefined}>
              Save draft
            </button>
            <p className="small muted">Saving puts the draft on the Approval desk for you to approve. Nothing is sent.</p>
          </div>
        </form>
      ) : null}
    </section>
  );
}
