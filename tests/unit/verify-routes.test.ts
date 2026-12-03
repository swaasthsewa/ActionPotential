// CR-02 W2-I2: CR2-R29.3 and decision D2 (nothing public). No route serves a workspace's key, checkpoints or verification
// result to anyone who is not signed in to that workspace. The pages and routes that reach verificationKeyBundle read the session
// first and pass only the session's workspace; the route answers with a Location of fixed codes, never the bundle. Next.js pages
// cannot be loaded by node:test, so the pages are read as source; the route's logic is verifyFormAction (tests/unit/verify-bundle.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { needsSession } from "../../src/platform/security/edge-guard.ts";
import { toPosix } from "./posix-path.ts";

const ROOT = join(import.meta.dirname, "..", "..");

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

const rel = (p: string): string => toPosix(p.slice(ROOT.length + 1));
const BUNDLE_IMPORT = /from\s+["'][^"']*modules\/consent\/ledger\/(contracts|key-bundle)\.ts["']/;
/** The files under app/ that reach the bundle. A new one must be added here, with its own session check below. */
const READERS = ["app/api/consent/verify/route.ts", "app/consent/page.tsx", "app/exports/receipt/[id]/page.tsx", "app/verify/page.tsx"];

test("only the known pages and the verify route import the verification key bundle", () => {
  const found = filesUnder(join(ROOT, "app"))
    .filter((f) => BUNDLE_IMPORT.test(readFileSync(f, "utf8")))
    .map(rel)
    .sort();
  assert.deepEqual(found, READERS);
  // The public trust page and its verifier stay on the Sample_Data key and never reach a workspace's bundle.
  for (const f of ["app/trust/page.tsx", "app/api/trust/verify/route.ts"]) assert.doesNotMatch(readFileSync(join(ROOT, f), "utf8"), /verificationKeyBundle|key-bundle/, f);
});

test("each page reads the session before the bundle, and asks for the session's own workspace only", () => {
  // CR-02 W2-H4 (ZH): the printable receipt checks its signature against the owner's own bundle and links its QR to /verify.
  for (const f of ["app/consent/page.tsx", "app/exports/receipt/[id]/page.tsx", "app/verify/page.tsx"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    const session = src.indexOf("await sessionOrRedirect()");
    const read = src.indexOf("verificationKeyBundle(");
    assert.ok(session > 0, `${f} reads the session`);
    assert.ok(read > session, `${f} reads the session before the bundle`);
    const calls = [...src.matchAll(/verificationKeyBundle\(([^)]*\))\)/g)].map((m) => m[1]);
    assert.deepEqual(calls, ["sessionContext(session)"], `${f} passes the session's context, never a value from the request`);
  }
  // /consent is the owner's page: the staff refusal comes before any ledger or bundle read (CR1-R13.1).
  const consent = readFileSync(join(ROOT, "app/consent/page.tsx"), "utf8");
  assert.ok(consent.indexOf("if (refused) return") < consent.indexOf("verificationKeyBundle("));
});

test("the verify route checks the site, then the session, and hands the bundle only to verifyFormAction", () => {
  const src = readFileSync(join(ROOT, "app/api/consent/verify/route.ts"), "utf8");
  const site = src.indexOf("crossSite(req)");
  const gate = src.indexOf("await requireSession()");
  const action = src.indexOf("verifyFormAction(");
  assert.ok(site > 0 && gate > site && action > gate, "crossSite, then requireSession, then the action");
  assert.match(src, /verifyFormAction\(\s*gate,/, "the action gets the gate, so no session means no read (verify-bundle.test.ts)");
  // The bundle is never put in a response body: the only use is as the action's reader.
  assert.deepEqual([...src.matchAll(/verificationKeyBundle/g)].length, 2, "imported once and passed once");
  assert.match(src, /^\s+verificationKeyBundle,\s*$/m);
  assert.doesNotMatch(src, /JSON\.stringify\([^)]*bundle/i);
});

test("the verify route needs a session at the edge as well", () => {
  assert.equal(needsSession("/api/consent/verify"), true);
});

test("/verify needs a session at the edge (D2)", () => {
  assert.equal(needsSession("/verify"), true);
  assert.equal(needsSession("/verify/anything"), true);
});
