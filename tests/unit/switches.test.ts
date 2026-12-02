// Theme and motion switch logic (task 14.2): CR1-R20.1, CR1-R20.2, CR1-R20.4, CR1-R21.1, CR1-R21.2, AC-R34.2, AC-R34.7.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MOTION_EVENT, MOTION_LEVELS, MOTION_STORAGE_KEY, THEME_EVENT, THEMES, THEME_STORAGE_KEY } from "../../src/platform/theme/init-script.ts";
import {
  MOTION_OPTIONS,
  SWITCH_MOTION_EVENT,
  SWITCH_MOTION_KEY,
  SWITCH_MOTION_LEVELS,
  SWITCH_THEME_EVENT,
  SWITCH_THEME_KEY,
  SWITCH_THEMES,
  THEME_OPTIONS,
  applyMotion,
  applyTheme,
  motionChoiceFrom,
  switchButtons,
  themeChoiceFrom,
  type SwitchEnv,
} from "../../src/platform/theme/switches.ts";

/** A fake <html>, storage and event target that record what the apply functions did. */
function fakeEnv(opts: { storageThrows?: "get" | "set" } = {}) {
  const attrs = new Map<string, string>();
  const stored = new Map<string, string>();
  const events: { type: string; detail: unknown }[] = [];
  const target = new EventTarget();
  for (const type of [SWITCH_THEME_EVENT, SWITCH_MOTION_EVENT]) {
    target.addEventListener(type, (e) => events.push({ type, detail: (e as CustomEvent).detail }));
  }
  const env: SwitchEnv = {
    root: { setAttribute: (k: string, v: string) => void attrs.set(k, v) },
    storage: () => {
      if (opts.storageThrows === "get") throw new Error("SecurityError: storage is blocked");
      return {
        setItem: (k: string, v: string) => {
          if (opts.storageThrows === "set") throw new Error("QuotaExceededError");
          stored.set(k, v);
        },
      };
    },
    target,
  };
  return { env, attrs, stored, events };
}

test("the switch names match the init script, which reads the same keys before first paint", () => {
  assert.deepEqual([...SWITCH_THEMES], [...THEMES]);
  assert.deepEqual([...SWITCH_MOTION_LEVELS], [...MOTION_LEVELS]);
  assert.equal(SWITCH_THEME_KEY, THEME_STORAGE_KEY);
  assert.equal(SWITCH_MOTION_KEY, MOTION_STORAGE_KEY);
  assert.equal(SWITCH_THEME_EVENT, THEME_EVENT);
  assert.equal(SWITCH_MOTION_EVENT, MOTION_EVENT);
  assert.deepEqual(THEME_OPTIONS.map((o) => o.value), [...THEMES]);
  assert.deepEqual(MOTION_OPTIONS.map((o) => o.value), [...MOTION_LEVELS]);
});

test("the theme switch offers Light, Dark, Kiroween and System; the motion switch Full, Calm and Off (CR1-R20.1, CR1-R21.1)", () => {
  assert.deepEqual(THEME_OPTIONS.map((o) => o.label), ["Light", "Dark", "Kiroween", "System"]);
  assert.deepEqual(MOTION_OPTIONS.map((o) => o.label), ["Full", "Calm", "Off"]);
});

test("only the current choice is pressed, and nothing is pressed before the island has read <html>", () => {
  assert.deepEqual(switchButtons(THEME_OPTIONS, null).map((b) => b.pressed), [false, false, false, false]);
  assert.deepEqual(switchButtons(THEME_OPTIONS, "kiroween").map((b) => b.pressed), [false, false, true, false]);
  assert.deepEqual(switchButtons(MOTION_OPTIONS, "off").map((b) => b.pressed), [false, false, true]);
});

test("reading <html> accepts only known values", () => {
  for (const t of THEMES) assert.equal(themeChoiceFrom(t), t);
  for (const m of MOTION_LEVELS) assert.equal(motionChoiceFrom(m), m);
  for (const bad of [null, undefined, "", "Dark", "sepia", "full"]) assert.equal(themeChoiceFrom(bad), null, String(bad));
  for (const bad of [null, undefined, "", "Off", "reduced", "dark"]) assert.equal(motionChoiceFrom(bad), null, String(bad));
});

test("choosing a theme applies it, stores it under ap-theme and fires aptheme with the theme (CR1-R20.2, CR1-R20.4)", () => {
  const { env, attrs, stored, events } = fakeEnv();
  assert.equal(applyTheme(env, "dark"), true);
  assert.equal(attrs.get("data-theme"), "dark");
  assert.equal(stored.get("ap-theme"), "dark");
  assert.deepEqual(events, [{ type: "aptheme", detail: { theme: "dark" } }]);
  assert.equal(attrs.has("data-motion-chosen"), false);
});

test("choosing a motion level applies it, marks it chosen, stores it under ap-motion and fires apmotion (CR1-R21.1, CR1-R21.2)", () => {
  const { env, attrs, stored, events } = fakeEnv();
  assert.equal(applyMotion(env, "calm"), true);
  assert.equal(attrs.get("data-motion"), "calm");
  assert.equal(attrs.get("data-motion-chosen"), "");
  assert.equal(stored.get("ap-motion"), "calm");
  assert.deepEqual(events, [{ type: "apmotion", detail: { motion: "calm" } }]);
});

test("blocked or full storage still applies the choice and fires the event; it is only not remembered", () => {
  for (const storageThrows of ["get", "set"] as const) {
    const t = fakeEnv({ storageThrows });
    assert.equal(applyTheme(t.env, "light"), false);
    assert.equal(t.attrs.get("data-theme"), "light");
    assert.equal(t.events.length, 1);
    const m = fakeEnv({ storageThrows });
    assert.equal(applyMotion(m.env, "off"), false);
    assert.equal(m.attrs.get("data-motion"), "off");
    assert.equal(m.attrs.get("data-motion-chosen"), "");
    assert.equal(m.events.length, 1);
  }
});
