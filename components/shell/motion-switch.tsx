"use client";
// Motion switch island (task 14.2; CR1-R21.1, CR1-R21.2). The init script has already set <html data-motion> before first
// paint (full, or off under prefers-reduced-motion when nothing is stored). The server markup has no button pressed and the
// island reads <html> after hydration. A choice is applied, marked chosen, stored and announced with `apmotion`.
import { useEffect, useState } from "react";
import {
  MOTION_ATTR,
  MOTION_OPTIONS,
  SWITCH_MOTION_EVENT,
  applyMotion,
  motionChoiceFrom,
  switchButtons,
  type MotionLevel,
} from "../../src/platform/theme/switches.ts";
import { browserSwitchEnv } from "./browser-env.ts";
import { SegmentedSwitch } from "./segmented-switch.tsx";

export function MotionSwitch() {
  const [current, setCurrent] = useState<MotionLevel | null>(null);

  useEffect(() => {
    const sync = (): void => setCurrent(motionChoiceFrom(document.documentElement.getAttribute(MOTION_ATTR)));
    sync();
    window.addEventListener(SWITCH_MOTION_EVENT, sync);
    return () => window.removeEventListener(SWITCH_MOTION_EVENT, sync);
  }, []);

  const choose = (motion: MotionLevel): void => {
    applyMotion(browserSwitchEnv(), motion);
    setCurrent(motion);
  };

  return <SegmentedSwitch label="Motion level" buttons={switchButtons(MOTION_OPTIONS, current)} onChoose={choose} />;
}
