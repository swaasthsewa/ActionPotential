// Expo_Mode service worker source (task 21.2, AC-R3.4a). Served at /sw.js. It keeps the Expo Mode page and the app's static
// files so the page opens with no network, including after a browser restart. The Offline_Queue itself is IndexedDB in the page.
// Only GET requests from this origin are touched: /capture/* pages network-first (cached copy when offline), /_next/static/*
// cache-first. Every other request goes to the network as usual. Bump CACHE when the caching rules change.
export const SW_CACHE = "ap-expo-v1";

export const SW_SCRIPT = `const CACHE = ${JSON.stringify(SW_CACHE)};
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("ap-expo-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
const save = (req, res) => { if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; };
self.addEventListener("message", (e) => {
  const d = e.data;
  if (!d || d.type !== "precache" || !Array.isArray(d.urls)) return;
  const same = d.urls.filter((u) => typeof u === "string" && new URL(u, self.location.href).origin === self.location.origin).slice(0, 100);
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(same.map((u) => fetch(u).then((r) => (r.ok ? c.put(u, r) : undefined)).catch(() => undefined)))));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/capture/") && req.mode === "navigate") {
    e.respondWith(fetch(req).then((r) => save(req, r)).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || new Response("You are offline, and this page has not been opened on this phone before.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }))));
    return;
  }
  if (url.pathname.startsWith("/_next/static/")) {
    e.respondWith(caches.match(req).then((r) => r || fetch(req).then((res) => save(req, res))));
  }
});
`;

export const MANIFEST = {
  name: "ActionPotential Expo Mode",
  short_name: "Expo Mode",
  description: "Capture business cards at your booth, with or without a network.",
  start_url: "/events",
  scope: "/",
  display: "standalone",
  orientation: "portrait",
  icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
};
