// The Expo Mode service worker (task 21.2, AC-R3.4a; CR-02 W1-E2: CR2-R12.2). The routing rules and the whole served script
// run here in a sandbox, with an in-memory Cache Storage and a fake network: the installed app's start page (/events) is kept at
// install, an offline launch shows the kept event list and the capture screens it links to, a page never opened answers the
// offline page, a redirect to /signin is never kept, and opening /signin drops the kept pages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { MANIFEST, SW_CACHE, SW_PRECACHE_MAX, SW_ROUTES, SW_SCRIPT, SW_START_URL } from "../../src/platform/expo/sw.ts";

const ORIGIN = "https://booth.example.com";
const EVENT = "11111111-2222-4333-8444-555555555555";
const OTHER = "66666666-2222-4333-8444-555555555555";

interface Routes {
  routeOf(method: string, href: string, origin: string, mode: string): "page" | "static" | "forget" | "pass";
  pageKey(href: string, origin: string): string | null;
  keepable(res: unknown): boolean;
  assetsOf(html: string, origin: string): string[];
  precacheList(urls: unknown, origin: string): string[];
}

const routes = (): Routes => runInNewContext(`${SW_ROUTES}\n({ routeOf, pageKey, keepable, assetsOf, precacheList })`, { URL }) as Routes;
/** Arrays made in the sandbox have its own Array: compare them as plain data. */
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

test("CR2-R12.2: the manifest starts the installed app at /events, and the worker keeps that page", () => {
  assert.equal(MANIFEST.start_url, "/events");
  assert.equal(SW_START_URL, MANIFEST.start_url);
  assert.equal(MANIFEST.scope, "/");
  assert.match(SW_CACHE, /^ap-expo-v\d+$/);
  assert.notEqual(SW_CACHE, "ap-expo-v1", "the rules changed, so the cache name moved on and the old cache is dropped");
});

test("routing: only same-origin GETs are touched; the event list and capture pages are pages, /_next/static is static", () => {
  const r = routes();
  const nav = (path: string, method = "GET", origin = ORIGIN) => r.routeOf(method, `${origin}${path}`, ORIGIN, "navigate");
  assert.equal(nav("/events"), "page");
  assert.equal(nav("/events?x=1"), "page");
  assert.equal(nav(`/capture/${EVENT}`), "page");
  assert.equal(nav(`/events/${EVENT}`), "pass", "the event page itself needs the network");
  assert.equal(nav("/events/new"), "pass");
  assert.equal(nav("/capture/"), "pass");
  assert.equal(nav(`/capture/${EVENT}/x`), "pass");
  assert.equal(nav("/"), "pass");
  assert.equal(nav("/approvals"), "pass");
  assert.equal(nav("/api/captures", "POST"), "pass");
  assert.equal(nav("/events", "POST"), "pass");
  assert.equal(nav("/events", "GET", "https://elsewhere.example.com"), "pass");
  assert.equal(r.routeOf("GET", `${ORIGIN}/events`, ORIGIN, "cors"), "pass", "a fetch of the page from a script is not a launch");
  assert.equal(r.routeOf("GET", `${ORIGIN}/_next/static/chunks/app.js`, ORIGIN, "no-cors"), "static");
  assert.equal(r.routeOf("GET", "https://cdn.example.com/_next/static/a.js", ORIGIN, "no-cors"), "pass");
  assert.equal(nav("/signin"), "forget");
  assert.equal(nav("/signup"), "forget");
  assert.equal(r.routeOf("GET", "not a url", ORIGIN, "navigate"), "pass");
  assert.equal(r.pageKey(`${ORIGIN}/events?from=install`, ORIGIN), `${ORIGIN}/events`, "one kept copy per page, whatever the query");
  assert.equal(r.pageKey(`${ORIGIN}/approvals`, ORIGIN), null);
});

test("routing: a redirect is never kept, and only same-origin static files and pages are precached", () => {
  const r = routes();
  assert.equal(r.keepable({ status: 200, type: "basic", redirected: false }), true);
  assert.equal(r.keepable({ status: 200, type: "basic", redirected: true }), false, "followed to /signin");
  assert.equal(r.keepable({ status: 0, type: "opaqueredirect", redirected: false }), false);
  assert.equal(r.keepable({ status: 503, type: "basic", redirected: false }), false);
  assert.equal(r.keepable(null), false);
  const html = `<link rel="stylesheet" href="/_next/static/css/a.css"><script src="/_next/static/chunks/b.js?v=1&amp;x=2"></script><script src="https://cdn.example.com/_next/static/c.js"></script><a href="/events">x</a><img src="/icon.svg">`;
  assert.deepEqual(plain(r.assetsOf(html, ORIGIN)), [`${ORIGIN}/_next/static/css/a.css`, `${ORIGIN}/_next/static/chunks/b.js?v=1&x=2`]);
  assert.deepEqual(plain(r.precacheList([`/capture/${EVENT}`, `/capture/${EVENT}`, "/events", `${ORIGIN}/_next/static/x.js`, "https://elsewhere.example.com/events", "/api/captures", 7, "/approvals"], ORIGIN)), [
    `${ORIGIN}/capture/${EVENT}`,
    `${ORIGIN}/events`,
    `${ORIGIN}/_next/static/x.js`,
  ]);
  assert.deepEqual(plain(r.precacheList("nope", ORIGIN)), []);
  assert.equal(r.precacheList(Array.from({ length: 150 }, (_, n) => `/_next/static/${n}.js`), ORIGIN).length, SW_PRECACHE_MAX);
});

// ---------- the served script, end to end ----------

type Handler = (e: Record<string, unknown>) => void;

class FakeCache {
  readonly entries = new Map<string, Response>();
  async put(key: string | { url: string }, res: Response): Promise<void> {
    this.entries.set(typeof key === "string" ? key : key.url, res);
  }
  async match(key: string | { url: string }): Promise<Response | undefined> {
    const hit = this.entries.get(typeof key === "string" ? key : key.url);
    return hit?.clone();
  }
  async keys(): Promise<{ url: string }[]> {
    return [...this.entries.keys()].map((url) => ({ url }));
  }
  async delete(key: string | { url: string }): Promise<boolean> {
    return this.entries.delete(typeof key === "string" ? key : key.url);
  }
}

const page = (body: string): Response => new Response(body, { status: 200, headers: { "Content-Type": "text/html" } });
const redirectedTo = (body: string): Response => {
  const r = page(body);
  Object.defineProperty(r, "redirected", { value: true });
  return r;
};

function worker(net: { online: boolean; answer: (url: string) => Response }) {
  const handlers = new Map<string, Handler>();
  const stores = new Map<string, FakeCache>();
  const fetched: string[] = [];
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new FakeCache());
      return stores.get(name);
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (key: string | { url: string }) => {
      for (const c of stores.values()) {
        const hit = await c.match(key);
        if (hit) return hit;
      }
      return undefined;
    },
  };
  const fetchFake = async (input: string | { url: string }) => {
    const url = typeof input === "string" ? input : input.url;
    fetched.push(url);
    if (!net.online) throw new TypeError("Failed to fetch");
    return net.answer(url);
  };
  const self = {
    location: { href: `${ORIGIN}/sw.js`, origin: ORIGIN },
    addEventListener: (type: string, fn: Handler) => handlers.set(type, fn),
    skipWaiting: () => undefined,
    clients: { claim: async () => undefined },
  };
  runInNewContext(SW_SCRIPT, { self, caches, fetch: fetchFake, Response, URL });
  const settle = () => new Promise((r) => setTimeout(r, 5));
  async function dispatch(type: string, extra: Record<string, unknown>): Promise<{ response?: Response }> {
    const waits: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    handlers.get(type)?.({ ...extra, waitUntil: (p: Promise<unknown>) => void waits.push(p), respondWith: (p: Promise<Response>) => void (response = p) });
    const res = response ? await response : undefined;
    await Promise.all(waits);
    await settle();
    return res ? { response: res } : {};
  }
  const navigate = (path: string) => dispatch("fetch", { request: { method: "GET", url: `${ORIGIN}${path}`, mode: "navigate" } });
  const kept = () => [...(stores.get(SW_CACHE)?.entries.keys() ?? [])].sort();
  return { dispatch, navigate, kept, fetched, stores };
}

const LIST = `<html><head><link rel="stylesheet" href="/_next/static/css/app.css"></head><body><h1>Events</h1><a href="/capture/${EVENT}">Open Expo Mode</a><script src="/_next/static/chunks/events.js"></script></body></html>`;
const CAPTURE = `<html><body><h1>Expo Mode</h1><script src="/_next/static/chunks/capture.js"></script></body></html>`;
const answer = (url: string): Response => {
  const path = new URL(url).pathname;
  if (path === "/events") return page(LIST);
  if (path.startsWith("/capture/")) return page(CAPTURE);
  return new Response(`/* ${path} */`, { status: 200 });
};

test("CR2-R12.2: install keeps /events and its files; an offline launch shows the list and opens a capture screen kept from it", async () => {
  const net = { online: true, answer };
  const sw = worker(net);
  await sw.dispatch("install", {});
  assert.deepEqual(sw.kept(), [`${ORIGIN}/_next/static/chunks/events.js`, `${ORIGIN}/_next/static/css/app.css`, `${ORIGIN}/events`]);

  // The list page asks for the capture screens it links to.
  await sw.dispatch("message", { data: { type: "precache", urls: ["/events", `/capture/${EVENT}`, "https://elsewhere.example.com/x"] } });
  assert.ok(sw.kept().includes(`${ORIGIN}/capture/${EVENT}`));
  assert.ok(sw.kept().includes(`${ORIGIN}/_next/static/chunks/capture.js`), "the capture screen's own script is kept with it");
  assert.ok(!sw.fetched.some((u) => u.startsWith("https://elsewhere")));
  assert.equal(sw.fetched.filter((u) => u === `${ORIGIN}/events`).length, 1, "a page already kept is not fetched again by a precache");

  net.online = false;
  const launch = await sw.navigate("/events");
  assert.equal(launch.response?.status, 200);
  assert.match((await launch.response?.text()) ?? "", /<h1>Events<\/h1>.*\/capture\//s);
  const open = await sw.navigate(`/capture/${EVENT}?from=list`);
  assert.match((await open.response?.text()) ?? "", /<h1>Expo Mode<\/h1>/);
  const script = await sw.dispatch("fetch", { request: { method: "GET", url: `${ORIGIN}/_next/static/chunks/capture.js`, mode: "no-cors" } });
  assert.equal(script.response?.status, 200);

  // A capture screen never opened on this phone says so, with a way back to the list.
  const never = await sw.navigate(`/capture/${OTHER}`);
  assert.equal(never.response?.status, 503);
  assert.match((await never.response?.text()) ?? "", /You are offline.*Open the event list/s);
});

test("online, pages are network-first and refreshed; a signed-out redirect is never kept; /signin drops the kept pages", async () => {
  let list = LIST;
  const net = { online: true, answer: (url: string) => (new URL(url).pathname === "/events" ? page(list) : answer(url)) };
  const sw = worker(net);
  await sw.dispatch("install", {});
  list = LIST.replace("<h1>Events</h1>", "<h1>Events</h1><p>New event</p>");
  const fresh = await sw.navigate("/events");
  assert.match((await fresh.response?.text()) ?? "", /New event/);
  net.online = false;
  assert.match((await (await sw.navigate("/events")).response?.text()) ?? "", /New event/, "the fresh copy was kept");

  // Signed out: the network sends /events to /signin. That answer is shown but never kept.
  const out = worker({ online: true, answer: (url) => (new URL(url).pathname === "/events" ? redirectedTo("<h1>Sign in</h1>") : answer(url)) });
  await out.dispatch("install", {});
  assert.deepEqual(out.kept(), []);

  // Opening /signin forgets the pages but keeps the static files; the request itself goes to the network.
  net.online = true;
  await sw.dispatch("message", { data: { type: "precache", urls: [`/capture/${EVENT}`] } });
  const signin = await sw.navigate("/signin");
  assert.equal(signin.response, undefined, "not answered by the worker");
  assert.ok(sw.kept().length > 0);
  assert.ok(sw.kept().every((u) => u.includes("/_next/static/")), sw.kept().join(", "));
});

test("activation drops the older ap-expo caches and nothing else", async () => {
  const sw = worker({ online: true, answer });
  sw.stores.set("ap-expo-v1", new FakeCache());
  sw.stores.set("other-app", new FakeCache());
  await sw.dispatch("activate", {});
  assert.deepEqual([...sw.stores.keys()].sort(), ["other-app"]);
});

// CR-02 W3-L7 (CR2-R41.1, CR-U07): PNG app icons ship beside the SVG, and each one the manifest names exists with its size.
test("the manifest names PNG icons that exist in public/ at the sizes it states", async () => {
  const { readFileSync } = await import("node:fs");
  const pngs = MANIFEST.icons.filter((i) => i.type === "image/png");
  assert.deepEqual(pngs.map((i) => `${i.sizes} ${i.purpose}`), ["192x192 any", "512x512 any", "512x512 maskable"]);
  for (const i of [...pngs, { src: "/apple-touch-icon.png", sizes: "180x180" }]) {
    const b = readFileSync(new URL(`../../public${i.src}`, import.meta.url));
    assert.deepEqual([...b.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${i.src} is a PNG`);
    const [w, h] = [b.readUInt32BE(16), b.readUInt32BE(20)];
    assert.equal(`${w}x${h}`, i.sizes, i.src);
  }
});
