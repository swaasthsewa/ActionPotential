// Parallax gate and offset maths (CR1-R23.1, Addendum 15.4). Pure, so the rules are unit tested without a browser;
// components/shell/parallax-driver.tsx applies the result to --px and --py on <html>.
import { MOTION_LEVELS, type MotionLevel } from "./constants.ts";

/** Parallax runs at this viewport width and wider. styles/motion.css turns the layers off below it. */
export const PARALLAX_MIN_WIDTH = 640;
/** Largest offset of the front layer, in px: across (x) and down (y). The back and middle layers move 0.35 and 0.65 of it. */
export const PARALLAX_MAX_X = 10;
export const PARALLAX_MAX_Y = 7;

export interface ParallaxOffset {
  px: number;
  py: number;
}

/** The offset when parallax is not running. */
export const PARALLAX_REST: ParallaxOffset = { px: 0, py: 0 };

/** Reads `<html data-motion>`. A missing or unknown value is `full`, the default level (OD-O = B). */
export function motionFrom(value: string | null | undefined): MotionLevel {
  return (MOTION_LEVELS as readonly string[]).includes(value ?? "") ? (value as MotionLevel) : "full";
}

/** Parallax runs only at the full level and at 640 px and wider. */
export function parallaxActive(motion: MotionLevel, viewportWidth: number): boolean {
  return motion === "full" && Number.isFinite(viewportWidth) && viewportWidth >= PARALLAX_MIN_WIDTH;
}

const clamp = (n: number): number => Math.min(1, Math.max(-1, n));
const round = (n: number): number => Math.round(n * 100) / 100 || 0; // `|| 0` turns -0 into 0

/**
 * Pointer position to layer offset: the viewport centre is 0, and the edges are ±10 px across and ±7 px down.
 * A pointer outside the viewport is held at the edge; an empty viewport gives the rest offset.
 */
export function parallaxOffset(clientX: number, clientY: number, width: number, height: number): ParallaxOffset {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return PARALLAX_REST;
  return {
    px: round(clamp((clientX / width) * 2 - 1) * PARALLAX_MAX_X),
    py: round(clamp((clientY / height) * 2 - 1) * PARALLAX_MAX_Y),
  };
}

/** The CSS value written to --px or --py, for example `-4.5px`. */
export const toPx = (n: number): string => `${n}px`;
