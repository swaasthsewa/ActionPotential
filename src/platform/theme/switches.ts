// Theme and motion switch logic (task 14.2; CR1-R20.1, CR1-R20.2, CR1-R20.4, CR1-R21.1). Pure apart from the apply
// functions, which take the root element, the storage and the event target as arguments so they are unit tested without a
// browser. components/shell/theme-switch.tsx and motion-switch.tsx are the islands that call them.
//
// The names come from ./constants.ts, which has no imports, so the islands never pull init-script.ts (node:crypto) into the
// browser bundle.
import { MOTION_EVENT, MOTION_LEVELS, MOTION_STORAGE_KEY, THEMES, THEME_EVENT, THEME_STORAGE_KEY, type MotionLevel, type Theme } from "./constants.ts";

export type { MotionLevel, Theme };

export const SWITCH_THEMES: readonly Theme[] = THEMES;
export const SWITCH_MOTION_LEVELS: readonly MotionLevel[] = MOTION_LEVELS;
export const SWITCH_THEME_KEY = THEME_STORAGE_KEY;
export const SWITCH_MOTION_KEY = MOTION_STORAGE_KEY;
export const SWITCH_THEME_EVENT = THEME_EVENT;
export const SWITCH_MOTION_EVENT = MOTION_EVENT;
export const THEME_ATTR = "data-theme";
export const MOTION_ATTR = "data-motion";
export const MOTION_CHOSEN_ATTR = "data-motion-chosen";

export interface SwitchOption<T extends string> {
  value: T;
  label: string;
}

export const THEME_OPTIONS: readonly SwitchOption<Theme>[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "kiroween", label: "Kiroween" },
  { value: "system", label: "System" },
];

export const MOTION_OPTIONS: readonly SwitchOption<MotionLevel>[] = [
  { value: "full", label: "Full" },
  { value: "calm", label: "Calm" },
  { value: "off", label: "Off" },
];

/** The theme on `<html data-theme>`, or null when it is missing or unknown (then no button shows as pressed). */
export function themeChoiceFrom(value: string | null | undefined): Theme | null {
  return SWITCH_THEMES.find((t) => t === value) ?? null;
}

/** The level on `<html data-motion>`, or null when it is missing or unknown. */
export function motionChoiceFrom(value: string | null | undefined): MotionLevel | null {
  return SWITCH_MOTION_LEVELS.find((m) => m === value) ?? null;
}

export interface SwitchButton<T extends string> extends SwitchOption<T> {
  pressed: boolean;
}

/** One button per option; only the current one is pressed. Before the island has read `<html>`, current is null. */
export function switchButtons<T extends string>(options: readonly SwitchOption<T>[], current: T | null): SwitchButton<T>[] {
  return options.map((o) => ({ ...o, pressed: o.value === current }));
}

/** What the apply functions touch. In the browser: document.documentElement, () => localStorage, and window. */
export interface SwitchEnv {
  root: Pick<Element, "setAttribute">;
  /** A getter, because reading `window.localStorage` itself throws when storage is blocked. */
  storage: () => Pick<Storage, "setItem">;
  target: Pick<EventTarget, "dispatchEvent">;
}

/** Writes a choice to storage. A blocked or full storage only means the choice is not remembered; the page keeps working. */
function remember(env: SwitchEnv, key: string, value: string): boolean {
  try {
    env.storage().setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Applies a theme at once, remembers it for the init script (which applies it before first paint on later loads) and fires
 * `aptheme` with `{ theme }` so SVG views can redraw. Returns whether the choice was stored.
 */
export function applyTheme(env: SwitchEnv, theme: Theme): boolean {
  env.root.setAttribute(THEME_ATTR, theme);
  const stored = remember(env, SWITCH_THEME_KEY, theme);
  env.target.dispatchEvent(new CustomEvent(SWITCH_THEME_EVENT, { detail: { theme } }));
  return stored;
}

/**
 * Applies a motion level at once and marks it as chosen, so it wins over `prefers-reduced-motion` (CR1-R21.2), remembers it
 * and fires `apmotion` with `{ motion }`. Returns whether the choice was stored.
 */
export function applyMotion(env: SwitchEnv, motion: MotionLevel): boolean {
  env.root.setAttribute(MOTION_ATTR, motion);
  env.root.setAttribute(MOTION_CHOSEN_ATTR, "");
  const stored = remember(env, SWITCH_MOTION_KEY, motion);
  env.target.dispatchEvent(new CustomEvent(SWITCH_MOTION_EVENT, { detail: { motion } }));
  return stored;
}
