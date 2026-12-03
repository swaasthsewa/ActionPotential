// Expo_Mode service worker source (task 21.2, AC-R3.4a). Served at /sw.js. It keeps the Expo Mode pages and the app's static
// files so they open with no network, including after a browser restart. The Offline_Queue itself is IndexedDB in the page.
// CR-02 W1-E2 (CR2-R12.2): the installed app starts at /events (MANIFEST.start_url), so the event list is cached too, and an
// offline launch shows it with links into the capture screens that are cached.
// Rules (SW_ROUTES, unit tested in tests/unit/expo-sw.test.ts by running this same source):
//   * only GET requests from this origin are touched; everything else goes to the network as usual;
//   * page navigations to /events and /capture/<id> are network-first: a fresh copy is kept, the kept copy answers offline,
//     and a page never opened on this phone answers a short offline page (503);
//   * /_next/static/* is cache-first (those files never change under one name);
//   * a page is kept only when it answered 200 at its own address: a redirect (to /signin when signed out) is never kept;
//   * opening /signin or /signup drops the kept pages (not the static files), so a phone handed to another person does not
//     show the last person's event list offline;
//   * install keeps the start page; the pages post a "precache" message with their own address, their script and style files
//     and (the event list) the capture pages it links to. Each kept page's own /_next/static files are kept with it, so a
//     capture page cached from the list still runs offline.
// Bump SW_CACHE when the caching rules change: activation drops every older ap-expo- cache.
export const SW_CACHE = "ap-expo-v2";

/** The installed app's start page (manifest start_url), cached at install. */
export const SW_START_URL = "/events";

/** The most addresses one precache message may ask for. */
export const SW_PRECACHE_MAX = 100;

/**
 * The service worker's routing rules as plain JavaScript, shared by the served script and the unit test (which runs this exact
 * text in a sandbox). No TypeScript here: it is sent to the browser as it is.
 */
export const SW_ROUTES = `const START_URL = ${JSON.stringify(SW_START_URL)};
const PAGE = /^\\/(?:events|capture\\/[A-Za-z0-9-]{1,64})$/;
const STATIC = /^\\/_next\\/static\\//;
/** "page", "static", "forget" (sign-in: drop kept pages, then the network) or "pass" (the network as usual). */
function routeOf(method, href, origin, mode) {
  if (method !== "GET") return "pass";
  let url;
  try { url = new URL(href); } catch (e) { return "pass"; }
  if (url.origin !== origin) return "pass";
  if (STATIC.test(url.pathname)) return "static";
  if (mode !== "navigate") return "pass";
  if (PAGE.test(url.pathname)) return "page";
  if (url.pathname === "/signin" || url.pathname === "/signup") return "forget";
  return "pass";
}
/** The cache key of a page: its path, without the query. */
function pageKey(href, origin) {
  const url = new URL(href, origin);
  return url.origin === origin && PAGE.test(url.pathname) ? url.origin + url.pathname : null;
}
/** A response worth keeping: 200, at the address asked for (never a redirect to the sign-in page). */
function keepable(res) {
  return !!res && res.status === 200 && res.type !== "opaqueredirect" && !res.redirected;
}
/** The same-origin /_next/static files a page's HTML loads (scripts, styles, preloads), at most 60. */
function assetsOf(html, origin) {
  const out = new Set();
  const re = /(?:src|href)="([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null && out.size < 60) {
    let url;
    try { url = new URL(m[1].replace(/&amp;/g, "&"), origin); } catch (e) { continue; }
    if (url.origin === origin && STATIC.test(url.pathname)) out.add(url.href);
  }
  return [...out];
}
/** The addresses of one precache message that this worker will fetch: same-origin pages and static files, at most ${SW_PRECACHE_MAX}. */
function precacheList(urls, origin) {
  if (!Array.isArray(urls)) return [];
  const out = [];
  for (const u of urls) {
    if (typeof u !== "string" || out.length >= ${SW_PRECACHE_MAX}) continue;
    let url;
    try { url = new URL(u, origin); } catch (e) { continue; }
    if (url.origin !== origin) continue;
    if (PAGE.test(url.pathname)) out.push(url.origin + url.pathname);
    else if (STATIC.test(url.pathname)) out.push(url.href);
  }
  return [...new Set(out)];
}
`;

export const SW_SCRIPT = `const CACHE = ${JSON.stringify(SW_CACHE)};
${SW_ROUTES}
const OFFLINE_PAGE = "<!doctype html><html lang=\\"en\\"><head><meta charset=\\"utf-8\\"><meta name=\\"viewport\\" content=\\"width=device-width, initial-scale=1\\"><title>Offline</title></head><body><main><h1>You are offline</h1><p>This page has not been opened on this phone before, so it cannot be shown without a network.</p><p><a href=\\"/events\\">Open the event list</a></p></main></body></html>";
const offline = () => new Response(OFFLINE_PAGE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
/** Keeps a page and, from its HTML, the static files it loads. */
async function keepPage(cache, key, res) {
  if (!keepable(res)) return;
  const html = await res.clone().text();
  await cache.put(key, res);
  await Promise.all(assetsOf(html, self.location.origin).map((a) => cache.match(a).then((hit) => hit || fetch(a).then((r) => (r.ok ? cache.put(a, r) : undefined))).catch(() => undefined)));
}
async function fetchAndKeep(cache, key) {
  const res = await fetch(key, { credentials: "same-origin", cache: "no-store" });
  await keepPage(cache, key, res);
}
self.addEventListener("install", (e) => {
  self.skipWaiting();
  // The start page, when this phone is signed in; a redirect to /signin is not kept.
  e.waitUntil(caches.open(CACHE).then((c) => fetchAndKeep(c, new URL(START_URL, self.location.origin).href)).catch(() => undefined));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("ap-expo-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("message", (e) => {
  const d = e.data;
  if (!d || d.type !== "precache") return;
  const list = precacheList(d.urls, self.location.origin);
  // Only what is missing is fetched: a page is refreshed each time it is opened online (network-first below).
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(list.map((u) => c.match(u).then((hit) => {
    if (hit) return undefined;
    return STATIC.test(new URL(u).pathname) ? fetch(u).then((r) => (r.ok ? c.put(u, r) : undefined)) : fetchAndKeep(c, u);
  }).catch(() => undefined)))));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  const route = routeOf(req.method, req.url, self.location.origin, req.mode);
  if (route === "page") {
    const key = pageKey(req.url, self.location.origin);
    e.respondWith(fetch(req).then((r) => {
      if (keepable(r)) { const copy = r.clone(); caches.open(CACHE).then((c) => keepPage(c, key, copy)).catch(() => undefined); }
      return r;
    }).catch(() => caches.match(key).then((r) => r || offline())));
    return;
  }
  if (route === "forget") {
    e.waitUntil(caches.open(CACHE).then((c) => c.keys().then((ks) => Promise.all(ks.filter((k) => pageKey(k.url, self.location.origin) !== null).map((k) => c.delete(k))))).catch(() => undefined));
    return;
  }
  if (route === "static") {
    e.respondWith(caches.match(req).then((r) => r || fetch(req).then((res) => { if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; })));
  }
});
`;

export const MANIFEST = {
  name: "ActionPotential Expo Mode",
  short_name: "Expo Mode",
  description: "Capture business cards at your booth, with or without a network.",
  // CR2-R12.2: the event list, which the service worker keeps for an offline launch.
  start_url: SW_START_URL,
  scope: "/",
  display: "standalone",
  orientation: "portrait",
  // CR2-R41.1 (CR-U07): PNG icons for installers that do not take an SVG; the maskable one keeps the mark inside the safe zone.
  icons: [
    { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};
