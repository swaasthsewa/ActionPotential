"use client";
// Card review screen (task 21.1, AC-R4.5, AC-R34.13). Client component: the photo on the left, the fields on the right. When a
// field has focus, or the pointer is over it, its source region is outlined on the photo. The outline is an inline SVG on a
// 0..1000 viewBox stretched over the photo; it uses SVG attributes and classes only, because the CSP forbids style attributes.
// The fields post to /api/captures/[id]/confirm, which saves them and deletes the photo. Without JavaScript the form still works;
// only the highlight needs it.
import { useState } from "react";
import type { ExtractedCard } from "../src/modules/cards/index.ts";
import { buildCardReview, MAX_FIELD_CHARS, regionRect } from "../src/views/card-review.ts";

export function CardReviewScreen({ captureId, card, imageSrc }: { captureId: string; card: ExtractedCard; imageSrc: string }) {
  const [focusId, setFocusId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const view = buildCardReview(card, imageSrc, hoverId ?? focusId);
  const box = view.image.highlight ? regionRect(view.image.highlight.box) : null;
  const active = view.rows.find((r) => r.id === (hoverId ?? focusId))?.label ?? (view.otherText.some((o) => o.id === (hoverId ?? focusId)) ? "Other text" : null);
  const watch = (id: string) => ({
    onFocus: () => setFocusId(id),
    onBlur: () => setFocusId((f) => (f === id ? null : f)),
    onMouseEnter: () => setHoverId(id),
    onMouseLeave: () => setHoverId((h) => (h === id ? null : h)),
  });
  return (
    <div className="cr-screen">
      <figure className="cr-photo">
        <div className="cr-frame">
          {/* A plain img: the photo is private and uncached, and next/image would cache it. */}
          <img className="cr-img" src={view.image.src} alt={view.image.alt} />
          <svg className="cr-overlay" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            {box ? <rect className="cr-highlight" x={box.x} y={box.y} width={box.width} height={box.height} rx="6" /> : null}
          </svg>
        </div>
        <figcaption className="app-muted" aria-live="polite">
          {active ? `Outlined on the photo: where "${active}" was read.` : "Select a detail to see where it was read on the photo."}
        </figcaption>
      </figure>
      <form method="post" action={`/api/captures/${encodeURIComponent(captureId)}/confirm`} className="auth-form cr-fields">
        {view.rows.length === 0 ? <p>No details were read from this card. Confirm to delete the photo.</p> : null}
        {view.rows.map((r) => {
          const w = watch(r.id);
          return (
            <label key={r.id} className={r.focused ? "cr-field cr-focused" : "cr-field"} onMouseEnter={w.onMouseEnter} onMouseLeave={w.onMouseLeave}>
              {r.label}
              <span className={r.needsCheck ? "auth-hint cr-check" : "auth-hint"}>
                {r.needsCheck ? `Check this one: ${r.confidencePercent}% sure.` : `${r.confidencePercent}% sure.`}
              </span>
              <input name={r.id} defaultValue={r.value} maxLength={MAX_FIELD_CHARS} autoComplete="off" onFocus={w.onFocus} onBlur={w.onBlur} />
            </label>
          );
        })}
        {view.otherText.length > 0 ? (
          <fieldset className="cr-other">
            <legend>Other text on the card</legend>
            <ul className="app-list">
              {view.otherText.map((o) => (
                <li key={o.id}>
                  <button type="button" className={o.focused ? "cr-other-text cr-focused" : "cr-other-text"} {...watch(o.id)}>
                    {o.text}
                  </button>
                </li>
              ))}
            </ul>
          </fieldset>
        ) : null}
        <p className="auth-hint">Clear a box to remove that detail.</p>
        <button type="submit">Confirm and delete the photo</button>
      </form>
    </div>
  );
}
