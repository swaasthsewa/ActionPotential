// The daily demo check script (task 28.3). AC-R47.14, AC-R50.5. Runs against a fake fetch; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { demoCheck, sessionPair, siteOrigin, type Fetch } from "../../scripts/demo-check.ts";

const ORIGIN = "https://demo.example.com";
const TOKEN = "a".repeat(43);
const see = (location: string, cookie?: string): Response => {
  const h = new Headers({ Location: location });
  if (cookie) h.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers: h });
};

interface Call {
  url: string;
  init: RequestInit;
}
function fakeSite(answers: { signIn?: Response; action?: Response; page?: Response }): { fetch: Fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/api/auth/demo")) return answers.signIn ?? see("/", `ap_session=${TOKEN}; Path=/; HttpOnly; Secure; SameSite=Lax`);
    if (url.endsWith("/api/demo/action")) return answers.action ?? see("/events/e1/visitors?new=1");
    return answers.page ?? new Response("ok", { status: 200 });
  };
  return { fetch, calls };
}
const header = (c: Call | undefined, name: string): string | undefined => (c?.init.headers as Record<string, string> | undefined)?.[name];

test("signs in as owner with the site Origin, keeps the cookie, runs the action and opens its page", async () => {
  const site = fakeSite({});
  const r = await demoCheck(ORIGIN, "visitor_consent", site.fetch);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(site.calls.length, 3);
  const [signIn, action, page] = site.calls;
  assert.equal(signIn?.url, `${ORIGIN}/api/auth/demo`);
  assert.equal(signIn?.init.body, "persona=owner");
  assert.equal(header(signIn, "Origin"), ORIGIN);
  assert.equal(signIn?.init.redirect, "manual");
  assert.equal(action?.init.body, "action=visitor_consent");
  assert.equal(header(action, "Origin"), ORIGIN);
  assert.equal(header(action, "Cookie"), `ap_session=${TOKEN}`);
  assert.equal(page?.url, `${ORIGIN}/events/e1/visitors?new=1`);
  assert.equal(header(page, "Cookie"), `ap_session=${TOKEN}`);
});

test("fails when the sign-in is refused, redirects to an error or sets no cookie", async () => {
  for (const signIn of [new Response("refused", { status: 403 }), see("/demo?error=disabled"), see("/")]) {
    const site = fakeSite({ signIn });
    const r = await demoCheck(ORIGIN, "visitor_consent", site.fetch);
    assert.equal(r.ok, false);
    assert.equal(site.calls.length, 1, "no action after a failed sign-in");
  }
});

test("fails when the action redirects to an error, or its page does not answer 200", async () => {
  for (const answers of [{ action: see("/?demo_error=failed#demo-actions") }, { action: see("/signin") }, { page: new Response("", { status: 500 }) }]) {
    const r = await demoCheck(ORIGIN, "import_chat", fakeSite(answers).fetch);
    assert.equal(r.ok, false);
  }
});

test("siteOrigin needs https except on localhost, and sessionPair picks the session cookie", () => {
  assert.deepEqual(siteOrigin("https://demo.example.com/some/path"), { ok: true, origin: ORIGIN });
  assert.equal(siteOrigin("http://demo.example.com").ok, false);
  assert.equal(siteOrigin("http://localhost:3000").ok, true);
  assert.equal(siteOrigin(undefined).ok, false);
  assert.equal(sessionPair(["other=1; Path=/", `ap_session=${TOKEN}; Path=/`]), `ap_session=${TOKEN}`);
  assert.equal(sessionPair(["ap_session=; Max-Age=0"]), undefined);
});
