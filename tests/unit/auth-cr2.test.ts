// CR2-R8.2 (W1-A2, D5): one sign-up rule. While SIGNUP_OPEN is false /signup shows a closed notice that says how to ask for an
// invite, POST /api/auth/signup refuses with a fixed code, and /signin does not offer "Create an account"; while it is true all
// three offer sign-up. CR2-R8.5 (W1-A5): the CSRF check accepts `Origin: null` only with `Sec-Fetch-Site: same-origin`, and
// a cross-site request fails it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PAGE_MESSAGES, SIGNUP_CLOSED_CODE, handleSignUp, isSameOrigin, isSameOriginRequest, messageForCode, type AuthHandlerDeps } from "../../src/platform/auth/handlers.ts";
import { SIGNUP_CLOSED_TITLE, SIGNUP_OPEN_TITLE, signInSwitch, signUpPageView } from "../../src/platform/auth/signup-page.ts";
import { SIGNUP_OPEN_DEFAULT } from "../../src/views/pricing.ts";

const CONTACT = "hello@example.com";

/** Deps whose every use fails the test: a closed sign-up must not touch the store or the limiters. */
function untouchable(): AuthHandlerDeps {
  const no = (what: string) => () => assert.fail(`${what} was used while sign-up is closed`);
  return {
    store: new Proxy({}, { get: (_t, k) => no(`store.${String(k)}`) }) as AuthHandlerDeps["store"],
    now: no("now") as () => Date,
    limiter: { hit: no("limiter") } as unknown as AuthHandlerDeps["limiter"],
    emailLimiter: { hit: no("email limiter") } as unknown as AuthHandlerDeps["limiter"],
  };
}

// ---- W1-A2: the API

test("CR2-R8.2: while sign-up is closed the API refuses with the fixed code and makes nothing", async () => {
  assert.equal(SIGNUP_CLOSED_CODE, "signup_closed");
  const r = await handleSignUp(untouchable(), { form: { email: "new@example.com", password: "a long enough phrase" }, ip: "192.0.2.1" }, { open: false });
  assert.deepEqual(r, { status: 303, location: "/signup?error=signup_closed" });
  assert.equal(r.setCookie, undefined);
  assert.match(messageForCode(SIGNUP_CLOSED_CODE) ?? "", /^Sign-up is closed for now, so no account was made\./);
  assert.ok(Object.hasOwn(PAGE_MESSAGES, SIGNUP_CLOSED_CODE));
});

test("CR2-R8.2: the route passes the one rule, and the default is closed", () => {
  assert.equal(SIGNUP_OPEN_DEFAULT, false);
  const route = readFileSync("app/api/auth/signup/route.ts", "utf8");
  assert.match(route, /handleSignUp\(await authDeps\("signup"\), \{ form: await readForm\(req\), ip: requestIp\(req\) \}, \{ open: signUpOpen\(\) \}\)/);
  const server = readFileSync("src/auth-server.ts", "utf8");
  assert.match(server, /import \{ publicContact, signupOpen \} from "\.\/web-data\.ts";/, "the rule is signupOpen() in src/web-data.ts");
  assert.match(server, /export function signUpOpen\(\): boolean \{\s+try \{\s+return signupOpen\(\);\s+\} catch \(e\) \{\s+logFailure\("signup rule", e\);\s+return false;/, "a config that cannot be read keeps sign-up closed");
});

// ---- W1-A2: the pages

test("CR2-R8.2: closed, /signup says how to ask for an invite, by mail to the public contact when it is set", () => {
  const v = signUpPageView({ open: false, contact: CONTACT });
  assert.equal(v.kind, "closed");
  if (v.kind !== "closed") return;
  assert.equal(v.title, SIGNUP_CLOSED_TITLE);
  assert.match(v.invited, /invite link/);
  assert.equal(`${v.ask} ${v.contact?.text} ${v.askAfter}`, `To ask for a workspace of your own, write to ${CONTACT} with your name and your business.`);
  assert.equal(v.contact?.href, `mailto:${CONTACT}?subject=Invite%20request`);
  assert.deepEqual(v.links.map((l) => l.href), ["/demo", "/signin"]);
  const none = signUpPageView({ open: false, contact: null });
  assert.ok(none.kind === "closed" && none.contact === null && /contact address is not set yet/.test(none.ask) && none.askAfter === "");
  for (const text of [v.title, v.lede, v.invited, v.ask, v.askAfter, none.kind === "closed" ? none.ask : ""]) assert.doesNotMatch(text, /!|Create an account/, text);
});

test("CR2-R8.2: open, /signup shows the form; closed, it shows no form", () => {
  assert.deepEqual(signUpPageView({ open: true, contact: CONTACT }).kind, "open");
  assert.equal(signUpPageView({ open: true, contact: null }).title, SIGNUP_OPEN_TITLE);
  const page = readFileSync("app/signup/page.tsx", "utf8");
  assert.match(page, /const open = signUpOpen\(\);/);
  assert.match(page, /if \(view\.kind === "closed"\) \{[\s\S]*?return \(/);
  // The closed branch returns before the form.
  const closed = page.slice(page.indexOf('if (view.kind === "closed")'), page.indexOf('<form className="auth-form"'));
  assert.ok(closed.length > 0 && !closed.includes("<form"), "the closed notice has no form");
});

test("CR2-R8.2: /signin offers Create an account only while sign-up is open", () => {
  assert.deepEqual(signInSwitch(true), { lead: "New here?", link: { text: "Create an account", href: "/signup" } });
  const closed = signInSwitch(false);
  assert.notEqual(closed.link.text, "Create an account");
  assert.doesNotMatch(`${closed.lead} ${closed.link.text}`, /Create an account/);
  assert.equal(closed.link.text, "Ask for an invite");
  assert.equal(closed.link.href, "/signup", "the invite notice");
  const page = readFileSync("app/signin/page.tsx", "utf8");
  assert.match(page, /signInSwitch\(signUpOpen\(\)\)/);
  const code = page.split("\n").filter((l) => !l.trimStart().startsWith("//")).join("\n");
  assert.doesNotMatch(code, /Create an account/, "the words come only from signInSwitch");
});

// ---- W1-A5: the CSRF check

test("CR2-R8.5: Origin null passes only with Sec-Fetch-Site same-origin; a cross-site request fails", () => {
  assert.equal(isSameOrigin("null", "app.test", "same-origin"), true);
  for (const site of [null, "same-site", "cross-site", "none", "junk"]) assert.equal(isSameOrigin("null", "app.test", site), false, String(site));
  assert.equal(isSameOrigin("null", "app.test"), false, "a caller that does not pass Sec-Fetch-Site keeps refusing Origin null");
  for (const origin of [null, "https://app.test", "null"]) assert.equal(isSameOrigin(origin, "app.test", "cross-site"), false, `cross-site with ${origin}`);
  assert.equal(isSameOrigin("https://evil.test", "app.test", "same-origin"), false, "the Origin must still name the Host");
  assert.equal(isSameOrigin("https://app.test", "app.test", "same-origin"), true);
  assert.equal(isSameOrigin(null, "app.test", "same-origin"), true);
  assert.equal(isSameOrigin(null, "app.test", null), true, "no Origin and no Sec-Fetch-Site: not a browser's cross-site post");
});

test("CR2-R8.5: isSameOriginRequest reads the request's own headers, and crossSite() uses it", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  assert.equal(isSameOriginRequest(h({ origin: "null", host: "app.test", "sec-fetch-site": "same-origin" })), true);
  assert.equal(isSameOriginRequest(h({ origin: "null", host: "app.test", "sec-fetch-site": "cross-site" })), false);
  assert.equal(isSameOriginRequest(h({ origin: "null", host: "app.test" })), false);
  assert.equal(isSameOriginRequest(h({ host: "app.test", "sec-fetch-site": "cross-site" })), false);
  assert.equal(isSameOriginRequest(h({ origin: "https://app.test", host: "app.test", "sec-fetch-site": "same-origin" })), true);
  assert.equal(isSameOriginRequest(h({ origin: "https://evil.test", host: "app.test", "sec-fetch-site": "cross-site" })), false);
  assert.match(readFileSync("src/auth-server.ts", "utf8"), /export function crossSite\(req: Request\): boolean \{\s+return !isSameOriginRequest\(req\.headers\);/);
});

test("sign-in returns to a capture or event page only (CR2-R12.3)", async () => {
  const { safeNext } = await import("../../src/platform/auth/handlers.ts");
  const id = "0b0b0b0b-0000-4000-8000-000000000001";
  assert.equal(safeNext(`/capture/${id}`), `/capture/${id}`);
  assert.equal(safeNext("/events"), "/events");
  assert.equal(safeNext(`/events/${id}`), `/events/${id}`);
  for (const bad of ["//evil.example", "https://evil.example/capture/x", "/admin", "/capture/../admin", "", null, 42]) assert.equal(safeNext(bad), null, String(bad));
});
