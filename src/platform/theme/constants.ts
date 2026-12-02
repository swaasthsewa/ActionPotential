// Theme and motion names shared by the server (init-script.ts) and the browser islands (switches, parallax driver).
// This module has no imports, so a client component can use it without pulling node:crypto (init-script.ts hashes the script)
// into the browser bundle.

export const THEMES = ["light", "dark", "kiroween", "system"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_STORAGE_KEY = "ap-theme";

/** Motion levels (CR1-R21, AC-R34.7). Full is the default; `prefers-reduced-motion` starts at off when nothing is stored. */
export const MOTION_LEVELS = ["full", "calm", "off"] as const;
export type MotionLevel = (typeof MOTION_LEVELS)[number];
export const MOTION_STORAGE_KEY = "ap-motion";
/** Fired on window when the theme changes, so SVG views can redraw (CR1-R20.4). detail: { theme }. */
export const THEME_EVENT = "aptheme";
/** Fired on window when the motion level changes. detail: { motion }. */
export const MOTION_EVENT = "apmotion";

/** Cookie that marks a Sandbox_Mode session, read by the init script so the *Simulated demo* tag shows before paint. */
export const SANDBOX_COOKIE = "ap_sandbox";
