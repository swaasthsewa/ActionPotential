// The browser side of SwitchEnv, for the client islands only: <html>, localStorage (read lazily, since the getter throws
// when storage is blocked) and window as the event target.
import type { SwitchEnv } from "../../src/platform/theme/switches.ts";

export function browserSwitchEnv(): SwitchEnv {
  return { root: document.documentElement, storage: () => window.localStorage, target: window };
}
