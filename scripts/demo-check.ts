// Daily demo check (task 28.3, AC-R47.14, AC-R50.5): signs in as the owner Demo_Persona on the Public_URL, runs one
// Demo_Action in the new Demo_Copy, and opens the page it leads to. Exits 1 with the failing step on any failure.
// Usage: demo-check.ts <publicUrl> [action]   (action defaults to visitor_consent; see DEMO_ACTIONS in src/modules/demo/actions.ts)
// The routes refuse cross-site posts (crossSite in src/auth-server.ts), so every post sends Origin equal to the site origin.
import { DEMO_ACTIONS } from "../src/modules/demo/actions.ts";
import { SESSION_COOKIE } from "../src/platform/auth/cookie.ts";
import { isMain } from "./lib/files.ts";

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type CheckResult = { ok: true; steps: string[] } | { ok: false; steps: string[]; reason: string };

/** The site origin, or an error for a URL the check must not call (plain HTTP is allowed for localhost only). */
export function siteOrigin(raw: string | undefined): { ok: true; origin: string } | { ok: false; reason: string } {
  let u: URL;
  try {
    u = new URL(raw ?? "");
  } catch {
    return { ok: false, reason: "the Public_URL is missing or not a URL" };
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return { ok: false, reason: "the Public_URL must use https" };
  return { ok: true, origin: u.origin };
}

/** `name=value` of the session cookie from the Set-Cookie headers, or undefined. */
export function sessionPair(setCookies: readonly string[]): string | undefined {
  for (const c of setCookies) {
    const pair = c.split(";")[0]?.trim() ?? "";
    if (pair.startsWith(`${SESSION_COOKIE}=`) && pair.length > SESSION_COOKIE.length + 1) return pair;
  }
  return undefined;
}

const form = (fields: Record<string, string>): string => new URLSearchParams(fields).toString();
const failed = (location: string): boolean => /[?&](demo_)?error=/.test(location) || location.startsWith("/signin") || location.startsWith("/demo");

export async function demoCheck(origin: string, action: string, fetchImpl: Fetch): Promise<CheckResult> {
  const steps: string[] = [];
  const post = (path: string, body: string, cookie?: string) =>
    fetchImpl(`${origin}${path}`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
      body,
    });

  const signIn = await post("/api/auth/demo", form({ persona: "owner" }));
  const signInTo = signIn.headers.get("location") ?? "";
  const cookie = sessionPair(signIn.headers.getSetCookie());
  steps.push(`sign in as owner: ${signIn.status} -> ${signInTo || "(no redirect)"}`);
  if (signIn.status !== 303 || failed(signInTo) || !cookie) return { ok: false, steps, reason: "the demo sign-in did not return a session" };

  const run = await post("/api/demo/action", form({ action }), cookie);
  const runTo = run.headers.get("location") ?? "";
  steps.push(`demo action ${action}: ${run.status} -> ${runTo || "(no redirect)"}`);
  if (run.status !== 303 || !runTo || failed(runTo)) return { ok: false, steps, reason: `the demo action ${action} failed` };

  const page = await fetchImpl(new URL(runTo, origin).toString(), { method: "GET", redirect: "manual", headers: { Cookie: cookie } });
  steps.push(`open ${runTo}: ${page.status}`);
  if (page.status !== 200) return { ok: false, steps, reason: `the page after ${action} answered ${page.status}` };
  return { ok: true, steps };
}

async function main(): Promise<number> {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const site = siteOrigin(args[0]);
  if (!site.ok) {
    console.error(`demo-check: ${site.reason}`);
    return 1;
  }
  const action = args[1] ?? "visitor_consent";
  if (!(DEMO_ACTIONS as readonly string[]).includes(action)) {
    console.error(`demo-check: unknown action ${action}; use one of ${DEMO_ACTIONS.join(", ")}`);
    return 1;
  }
  try {
    const r = await demoCheck(site.origin, action, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }));
    for (const s of r.steps) console.log(`demo-check: ${s}`);
    if (!r.ok) {
      console.error(`demo-check: FAILED: ${r.reason}`);
      return 1;
    }
    console.log(`demo-check: passed on ${site.origin}`);
    return 0;
  } catch (e) {
    console.error(`demo-check: FAILED: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exit(await main());
