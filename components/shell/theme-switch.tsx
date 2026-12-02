"use client";
// Theme switch island (task 14.2; CR1-R20.1, CR1-R20.2, CR1-R20.4). The nonced init script has already set <html data-theme>
// before first paint. The server cannot know the stored theme, so the server markup has no button pressed and the island
// reads <html> after hydration; both renders match. A choice is applied, stored and announced with `aptheme`.
import { useEffect, useState } from "react";
import {
  SWITCH_THEME_EVENT,
  THEME_ATTR,
  THEME_OPTIONS,
  applyTheme,
  switchButtons,
  themeChoiceFrom,
  type Theme,
} from "../../src/platform/theme/switches.ts";
import { browserSwitchEnv } from "./browser-env.ts";
import { SegmentedSwitch } from "./segmented-switch.tsx";

export function ThemeSwitch() {
  const [current, setCurrent] = useState<Theme | null>(null);

  useEffect(() => {
    const sync = (): void => setCurrent(themeChoiceFrom(document.documentElement.getAttribute(THEME_ATTR)));
    sync();
    // Another switch on the page (or any script that fires the event) keeps this one in step.
    window.addEventListener(SWITCH_THEME_EVENT, sync);
    return () => window.removeEventListener(SWITCH_THEME_EVENT, sync);
  }, []);

  const choose = (theme: Theme): void => {
    applyTheme(browserSwitchEnv(), theme);
    setCurrent(theme);
  };

  return <SegmentedSwitch label="Theme" buttons={switchButtons(THEME_OPTIONS, current)} onChoose={choose} />;
}
