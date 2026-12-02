"use client";
// Parallax island (task 15.3, CR1-R23.1, Addendum 15.4 and 15.5). Renders nothing. While <html data-motion="full"> and the
// window is 640 px or wider, it writes the pointer offset to --px and --py on <html> through the CSSOM (allowed by the
// CSP; only style attributes in the HTML are blocked), at most once per animation frame from a passive pointermove.
// When either condition stops holding (an `apmotion` event, a resize, or a data-motion change) it resets
// both to 0 and stops listening. The layer classes and their factors are in styles/motion.css.
import { useEffect } from "react";
import { MOTION_EVENT } from "../../src/platform/theme/constants.ts";
import { motionFrom, parallaxActive, parallaxOffset, PARALLAX_REST, toPx, type ParallaxOffset } from "../../src/platform/theme/parallax.ts";

export function ParallaxDriver(): null {
  useEffect(() => {
    const root = document.documentElement;
    let frame = 0;
    let pending: ParallaxOffset | null = null;
    let listening = false;

    const write = (o: ParallaxOffset): void => {
      root.style.setProperty("--px", toPx(o.px));
      root.style.setProperty("--py", toPx(o.py));
    };
    const flush = (): void => {
      frame = 0;
      if (pending) write(pending);
      pending = null;
    };
    const onMove = (e: PointerEvent): void => {
      pending = parallaxOffset(e.clientX, e.clientY, window.innerWidth, window.innerHeight);
      if (!frame) frame = window.requestAnimationFrame(flush);
    };
    const stop = (): void => {
      if (listening) window.removeEventListener("pointermove", onMove);
      listening = false;
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      pending = null;
      write(PARALLAX_REST);
    };
    const update = (): void => {
      const on = parallaxActive(motionFrom(root.getAttribute("data-motion")), window.innerWidth);
      if (on && !listening) {
        window.addEventListener("pointermove", onMove, { passive: true });
        listening = true;
      } else if (!on && listening) {
        stop();
      }
    };

    update();
    window.addEventListener(MOTION_EVENT, update);
    window.addEventListener("resize", update, { passive: true });
    // Also follow data-motion when a script changes it without dispatching the event.
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["data-motion"] });
    return () => {
      observer.disconnect();
      window.removeEventListener(MOTION_EVENT, update);
      window.removeEventListener("resize", update);
      stop();
    };
  }, []);
  return null;
}
