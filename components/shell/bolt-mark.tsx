"use client";
// The brand mark in the top bar (task 15.1; CR1-R19.1): an original bolt drawn for ActionPotential, 18 px with a 2.4 stroke.
// Decorative; the name follows it. A client module with no hooks, still in the server HTML: React streams a late child of an
// <svg> drawn by a server component inside an inline-styled `<svg style="display:none">`, which the CSP (`style-src 'self'`)
// refuses, so every inline SVG lives in a client module (tests/unit/no-inline-style.test.ts).
export function BoltMark() {
  return (
    <span className="ap-brand-mark" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" focusable="false">
        <path d="M14.5 2.5 5.5 13.2h6l-2 8.3 9-11.2h-6.1l2.1-7.8Z" />
      </svg>
    </span>
  );
}
