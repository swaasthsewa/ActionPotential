// Helpers for the video shots (tests/video/*.shot.ts): a visible pointer, holds for the viewer, and saving each clip by name.
import type { Page } from "@playwright/test";
import { mkdirSync } from "node:fs";

export const OUT = "video-out/shots";

/** A visible pointer that follows the mouse, so the viewer sees each click. */
export async function pointer(page: Page): Promise<void> {
  // The theme of the clips: Kiroween by default, to match the feature graph; VIDEO_THEME=light (or dark) records the others.
  // The tour panel (.ap-hud, fixed at the bottom right in a demo copy) is hidden, as in the gallery, so it never covers a shot.
  const theme = process.env.VIDEO_THEME ?? "kiroween";
  await page.addInitScript((t) => {
    try {
      localStorage.setItem("ap-theme", t);
    } catch {
      // A page without storage keeps its default theme.
    }
    const hide = () => document.querySelectorAll<HTMLElement>(".ap-hud").forEach((el) => el.style.setProperty("display", "none"));
    new MutationObserver(hide).observe(document, { childList: true, subtree: true });
  }, theme);
  await page.addInitScript(() => {
    const draw = () => {
      if (document.getElementById("video-pointer")) return;
      const dot = document.createElement("div");
      dot.id = "video-pointer";
      dot.setAttribute("aria-hidden", "true");
      const s = dot.style;
      s.position = "fixed";
      s.left = "0";
      s.top = "0";
      s.width = "26px";
      s.height = "26px";
      s.margin = "-13px 0 0 -13px";
      s.borderRadius = "50%";
      s.border = "3px solid #ff7a1a";
      s.background = "rgba(255, 122, 26, 0.25)";
      s.zIndex = "2147483647";
      s.pointerEvents = "none";
      s.transition = "transform 0.12s ease";
      document.body.appendChild(dot);
      addEventListener("mousemove", (e) => {
        s.left = `${e.clientX}px`;
        s.top = `${e.clientY}px`;
      });
      addEventListener("mousedown", () => (s.transform = "scale(0.7)"));
      addEventListener("mouseup", () => (s.transform = "none"));
    };
    if (document.body) draw();
    else addEventListener("DOMContentLoaded", draw);
  });
}

export const hold = (page: Page, ms = 1500) => page.waitForTimeout(ms);

/** Scrolls a region into view smoothly and holds on it. */
export async function show(page: Page, name: string | RegExp, ms = 1800): Promise<void> {
  const region = page.getByRole("region", { name }).first();
  await region.scrollIntoViewIfNeeded();
  await region.hover({ position: { x: 40, y: 20 } }).catch(() => undefined);
  await hold(page, ms);
}

/** Saves the clip under the shot's name once the page closes. */
export async function finish(page: Page, shot: string): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const video = page.video();
  await hold(page, 1200);
  await page.close();
  if (video) await video.saveAs(`${OUT}/${shot}.webm`);
}
