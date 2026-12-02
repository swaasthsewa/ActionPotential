"use client";
// One of the six status icons (components/icons/paths.ts). Decorative: the word next to it carries the meaning, so the svg is
// hidden from assistive tech. It takes the text colour (currentColor), so it follows every theme without colours in code.
// A client module so that its <path> children are made during the HTML render, never streamed in later: React streams a late
// child of an <svg> in an inline-styled `<svg style="display:none">`, which the CSP (`style-src 'self'`) refuses
// (tests/unit/no-inline-style.test.ts).
import { ICON_PATHS, ICON_SIZE_PX, type IconName } from "./paths.ts";

export function Icon({ name, size = ICON_SIZE_PX }: { name: IconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={`icon icon-${name}`}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ICON_PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
