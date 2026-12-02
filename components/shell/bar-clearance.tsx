"use client";
// Keeps the page clear of the fixed top bar (task 15.1, CR1-R19.1). Renders nothing. The bar's height depends on its content
// (the nav, the *Simulated demo* tag, wrapped switches, font size), so this island measures it with a ResizeObserver and
// writes it to --ap-bar-h on <html> through the CSSOM (allowed by the CSP; only style attributes in HTML are blocked).
// Before it runs, styles/chrome.css uses an estimate for each layout.
import { useEffect } from "react";
import { BAR_HEIGHT_VAR, TOP_BAR_ID, barHeightValue } from "../../src/platform/ui/bar.ts";

export function BarClearance(): null {
  useEffect(() => {
    const bar = document.getElementById(TOP_BAR_ID);
    if (!bar || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const write = (): void => {
      const value = barHeightValue(bar.getBoundingClientRect().height);
      if (value) root.style.setProperty(BAR_HEIGHT_VAR, value);
      else root.style.removeProperty(BAR_HEIGHT_VAR);
    };
    write();
    const observer = new ResizeObserver(write);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty(BAR_HEIGHT_VAR);
    };
  }, []);
  return null;
}
