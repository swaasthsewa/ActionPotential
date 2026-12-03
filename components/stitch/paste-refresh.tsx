"use client";
// Checks the pasted import again every few seconds while it is read (CR-02 W2-K5). /demo renders this island only while the
// board is in its reading stage, so the next render after the import finishes drops it and the timer stops. Without script,
// the page's <noscript> meta refresh does the same. A hidden tab is not refreshed until it is shown.
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function PasteRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") router.refresh();
    }, seconds * 1000);
    return () => window.clearInterval(timer);
  }, [router, seconds]);
  return null;
}
