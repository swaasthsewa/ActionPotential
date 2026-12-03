"use client";
// Checks the import again every few seconds while it is in progress (CR2-R14.3, W1-G3). The page renders this island only
// while the import is moving, so once it is finished, stopped or refused the next render drops it and the timer stops.
// With JavaScript off the page's <noscript> meta refresh does the same. A hidden tab is not refreshed until it is shown.
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") router.refresh();
    }, seconds * 1000);
    return () => window.clearInterval(timer);
  }, [router, seconds]);
  return null;
}
