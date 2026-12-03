"use client";
// Keeps the event list and its capture screens for an offline launch (CR-02 W1-E2; CR2-R12.2). Mounted on /events, the
// installed app's start page (MANIFEST.start_url). It registers the Expo Mode service worker (/sw.js, src/platform/expo/sw.ts)
// and asks it to keep this page, its scripts and styles, and the capture page of each listed event. The worker fetches only
// what it does not hold yet, keeps each page's own static files with it, and never keeps a redirect to /signin.
// Renders nothing.
import { useEffect } from "react";

export function OfflineReady({ capturePaths }: { capturePaths: string[] }) {
  const key = capturePaths.join("|");
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    let cancelled = false;
    navigator.serviceWorker
      .register("/sw.js")
      .then(async () => {
        const reg = await navigator.serviceWorker.ready;
        if (cancelled) return;
        const assets = Array.from(document.querySelectorAll("script[src],link[rel=stylesheet]"), (el) => (el as HTMLScriptElement).src || (el as HTMLLinkElement).href);
        reg.active?.postMessage({ type: "precache", urls: [location.pathname, ...assets, ...key.split("|").filter((p) => p !== "")] });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [key]);
  return null;
}
