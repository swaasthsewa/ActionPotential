"use client";
// Card X-ray (CR-01 task 26.1: CR1-R34.1 to CR1-R34.3, AC-R31, AC-R34.13; Addendum 15.14 D3 "Card X-ray"). Shared by the
// Person page (#card-xray, inside the Stitch_Board island) and /captures/[id]. The photo while it is kept, otherwise the card
// drawn from what was read (src/views/card-xray.ts). The reticle is one SVG rect that stays mounted and moves to the focused or
// hovered field, or to the Stitch_Board's active fact: its x, y, width and height change, and the 0.28 s ease is the .reticle
// transition in styles/motion.css, so the off level and reduced motion move it at once. SVG attributes and classes only, because
// the CSP forbids style attributes. Without script the form still posts and every value and confidence is listed.
// A Badge QR card (CR-01 task 50.2) has no photo: it is drawn, each detail says "From the badge QR", and Confirm deletes nothing.
import { useEffect, useState } from "react";
import type { ExtractedCard } from "../../src/modules/cards/index.ts";
import type { CaptureSource } from "../../src/modules/capture/index.ts";
import { MAX_FIELD_CHARS } from "../../src/views/card-review.ts";
import {
  BADGE_CONFIRM_LABEL,
  BADGE_CONFIRM_NOTE,
  CONFIRM_LABEL,
  CONFIRM_NOTE,
  DRAWN_CARD,
  PHOTO_PURGE_NOTE,
  PHOTO_VIEWBOX,
  cardValues,
  drawnCard,
  reticleFor,
  xrayCaption,
  xrayRows,
  type Rect,
} from "../../src/views/card-xray.ts";
import { Simulated } from "../shell.tsx";

export interface CardXrayProps {
  captureId: string;
  card: ExtractedCard | null;
  fields: Record<string, string>;
  /** The members-only photo route while the photo is kept, else null. */
  imageSrc: string | null;
  simulated: boolean;
  /** "review" shows the form that confirms the card; "view" lists the saved values. */
  mode: "review" | "view";
  /** The row id the Stitch_Board's active fact points at (for example `title:0`). */
  activeField?: string | null;
  /** Where Confirm returns to (the Person page); the capture page by default. */
  back?: string;
  /** A short line under the heading, for example when the card was confirmed. */
  note?: string | null;
  /** How the card's details were taken; a badge QR card is drawn and marked "From the badge QR". */
  source?: CaptureSource;
}

export function CardXray({ captureId, card, fields, imageSrc, simulated, mode, activeField = null, back, note, source = "card_photo" }: CardXrayProps) {
  const [focusId, setFocusId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  // The reticle keeps its last box while idle, so moving from one field to the next eases instead of jumping in.
  const [last, setLast] = useState<Rect | null>(null);
  const rows = xrayRows(card, fields, source);
  const badge = source === "badge_qr";
  const photo = imageSrc !== null;
  const drawn = drawnCard(cardValues(card, fields));
  const target = hoverId ?? focusId ?? activeField;
  const box = reticleFor(target, { photo, card, drawn });
  // Remembered after render, not during it (CR2-R1.2): setting state while rendering re-renders the island once more.
  const boxKey = box ? `${box.x} ${box.y} ${box.width} ${box.height}` : null;
  useEffect(() => {
    if (box) setLast(box);
    // boxKey stands for box: the effect runs when the box's numbers change, not on every new object.
  }, [boxKey]);
  const shown = box ?? last;
  const label = rows.find((r) => r.id === target)?.label ?? (target?.startsWith("other:") ? "Other text" : null);
  const watch = (id: string) => ({
    onFocus: () => setFocusId(id),
    onBlur: () => setFocusId((f) => (f === id ? null : f)),
    onMouseEnter: () => setHoverId(id),
    onMouseLeave: () => setHoverId((h) => (h === id ? null : h)),
  });
  const reticle = shown ? (
    <rect
      className={box ? "reticle xray-reticle cr-highlight" : "reticle xray-reticle is-idle"}
      x={shown.x}
      y={shown.y}
      width={shown.width}
      height={shown.height}
      rx={photo ? 6 : 8}
    />
  ) : null;
  const other = card?.other ?? [];

  return (
    <section id="card-xray" className="xray card pad-lg seam-card" aria-labelledby={`xray-h-${captureId}`}>
      <div className="xray-head">
        <span className="kicker">Card review X-ray</span>
        <h2 id={`xray-h-${captureId}`}>Focus any field to lock the reticle onto the card region</h2>
        {simulated ? (
          <p className="xray-tags">
            <Simulated /> <span className="small muted">card regions</span>
          </p>
        ) : null}
        {note ? <p className="small muted">{note}</p> : null}
      </div>
      <div className="cr-screen">
        <figure className="cr-photo">
          <div className="cr-frame">
            {photo ? (
              <>
                {/* A plain img: the photo is private and uncached, and next/image would cache it. */}
                <img className="cr-img" src={imageSrc} alt="The business card photo" />
                <svg className="cr-overlay" viewBox={`0 0 ${PHOTO_VIEWBOX} ${PHOTO_VIEWBOX}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
                  {reticle}
                </svg>
              </>
            ) : (
              <svg className="xray-card" viewBox={`0 0 ${DRAWN_CARD.width} ${DRAWN_CARD.height}`} role="img" aria-label={drawn.label} focusable="false">
                <rect className="xray-card-face" x="1" y="1" width={DRAWN_CARD.width - 2} height={DRAWN_CARD.height - 2} rx="16" />
                <rect className="xray-logo" x="20" y="20" width="54" height="54" rx="14" />
                <text className="xray-initials" x="47" y="54" textAnchor="middle">
                  {drawn.initials}
                </text>
                {drawn.texts.map((t) => (
                  <text key={t.id} className={t.className} x={t.x} y={t.y}>
                    {t.text}
                  </text>
                ))}
                {reticle}
              </svg>
            )}
          </div>
          <figcaption className="app-muted" aria-live="polite">
            {xrayCaption(label, photo, source)}
          </figcaption>
        </figure>

        {mode === "review" ? (
          <form method="post" action={`/api/captures/${encodeURIComponent(captureId)}/confirm`} className="auth-form cr-fields">
            {back ? <input type="hidden" name="back" value={back} /> : null}
            {rows.length === 0 ? <p>No details were read from this card. Confirm to delete the photo.</p> : null}
            {rows.map((r) => {
              const w = watch(r.id);
              return (
                <label key={r.id} className={target === r.id ? "cr-field cr-focused" : "cr-field"} onMouseEnter={w.onMouseEnter} onMouseLeave={w.onMouseLeave}>
                  {r.label}
                  <span className={r.needsCheck ? "auth-hint cr-check" : "auth-hint"}>{r.needsCheck ? `Check this one: ${r.confidence}.` : `${r.confidence ?? "Saved"}.`}</span>
                  <input name={r.id} defaultValue={r.value} maxLength={MAX_FIELD_CHARS} autoComplete="off" onFocus={w.onFocus} onBlur={w.onBlur} />
                </label>
              );
            })}
            {other.length > 0 ? (
              <fieldset className="cr-other">
                <legend>Other text on the card</legend>
                <ul className="app-list">
                  {other.map((o, i) => (
                    <li key={`other:${i}`}>
                      <button type="button" className={target === `other:${i}` ? "cr-other-text cr-focused" : "cr-other-text"} {...watch(`other:${i}`)}>
                        {o.text}
                      </button>
                    </li>
                  ))}
                </ul>
              </fieldset>
            ) : null}
            <p className="auth-hint">Clear a box to remove that detail. {badge ? BADGE_CONFIRM_NOTE : CONFIRM_NOTE}</p>
            <button type="submit">{badge ? BADGE_CONFIRM_LABEL : CONFIRM_LABEL}</button>
            {badge ? null : <p className="auth-hint">{PHOTO_PURGE_NOTE}</p>}
          </form>
        ) : (
          <div className="cr-fields">
            {rows.length === 0 ? <p>No details were kept for this card.</p> : null}
            <ul className="xray-rows">
              {rows.map((r) => (
                <li key={r.id}>
                  <button type="button" className={target === r.id ? "xray-row cr-focused" : "xray-row"} {...watch(r.id)}>
                    <span className="xray-row-label">{r.label}</span>
                    <span className="xray-row-value">{r.value}</span>
                    <span className="small muted">{r.confidence ?? "Checked by a member"}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
