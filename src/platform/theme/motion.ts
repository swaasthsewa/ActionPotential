// Shared names between styles/motion.css and the scripts that time or draw motion (CR1-R23.2, CR1-R23.3).

/** Custom property on <html> holding the delay between ledger sweep steps: 140 ms at full, 220 ms at calm, 0 at off. */
export const SWEEP_STEP_VAR = "--sweep-step";

/**
 * The id of the SVG arrow `<marker>` that a component draws in its own `<defs>`. At off, styles/motion.css sets
 * `marker-end: url(#ap-arrow)` on `.vein-path.active`, so an active path reads as a solid arrow with no pulse.
 */
export const ARROW_MARKER_ID = "ap-arrow";

/**
 * Parses a computed `--sweep-step` value (`140ms`, `0.22s`, `0`) into milliseconds. Anything else is 0, so a sweep
 * with an unreadable value shows its result at once instead of hanging.
 */
export function sweepStepMs(raw: string | null | undefined): number {
  const m = /^\s*(\d+(?:\.\d+)?|\.\d+)(ms|s)?\s*$/.exec(raw ?? "");
  if (!m) return 0;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) ? Math.round(n) : 0;
}
