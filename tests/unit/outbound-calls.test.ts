// CR2-P1 (static): the App sends no message to a contact, and the morning brief's webhook module is the only code that posts to
// an address a user gave (CR-02 W2-D4; CR2-R21, CR2-R9, CR2-R18). Reads the source of src/ and app/ (the server side; client
// components in components/ run in the user's browser and only call the App's own routes).
//
// The rule, for anyone adding an outbound call:
//   1. `fetch(` with anything but a string literal path ("/api/...") as its first argument may appear only in KNOWN_FETCHERS:
//      the AWS adapters (Bedrock, Transcribe and S3, whose hosts are built from the configured region and bucket, never
//      from user input), the Expo service worker (same-origin assets and pages), and the browser upload island on /imports/new, which PUTs
//      a file to the presigned S3 URL the App's own ticket route returned (CR-02 W3-L3; the configured bucket only).
//   2. Raw sockets and HTTP clients (node:http, node:https, node:http2, node:net, node:tls, node:dgram, undici) may be imported
//      only by src/modules/scheduler-jobs/webhook.ts, which vets every resolved address first (CR2-P12).
//   3. deliverWebhook (the one post to a user-given URL) is called only by the morning brief's send job (brief.ts).
//   4. No messaging or mail provider is named outside src/platform/account-mail/ (D1: account mail to a user's own address).
// A new outbound call needs a design change and an entry here, reviewed by Z0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const posix = (p: string): string => p.split(sep).join("/");

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) continue;
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

const SOURCES = [...files(join(ROOT, "src")), ...files(join(ROOT, "app"))].map((p) => ({ path: posix(relative(ROOT, p)), text: readFileSync(p, "utf8") }));

/** Comments removed (roughly), so a word in a comment does not count as a call. */
const code = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const KNOWN_FETCHERS = new Set(["src/platform/ai-live/bedrock.ts", "src/platform/ai-live/transcribe.ts", "src/platform/storage/s3.ts", "src/platform/expo/sw.ts", "app/imports/(streamed)/new/direct-upload.tsx"]);
const WEBHOOK_MODULE = "src/modules/scheduler-jobs/webhook.ts";

test("CR2-P1: fetch( with a non-constant URL appears only in the known AWS adapters and the service worker", () => {
  const offenders: string[] = [];
  for (const f of SOURCES) {
    const body = code(f.text);
    for (const m of body.matchAll(/\bfetch\s*\(\s*([^,)]*)/g)) {
      const arg = (m[1] ?? "").trim();
      const constantPath = /^(["'])\/[^"']*\1$/.test(arg) || /^`\/[^`$]*`$/.test(arg);
      if (!constantPath && !KNOWN_FETCHERS.has(f.path)) offenders.push(`${f.path}: fetch(${arg}`);
    }
  }
  assert.deepEqual(offenders, [], "a new outbound fetch needs a design change: see the rule at the top of this file");
});

test("CR2-P1: only the webhook module opens HTTP connections or sockets itself", () => {
  const offenders: string[] = [];
  const clients = /from\s+["'](node:)?(http|https|http2|net|tls|dgram)["']|require\(\s*["'](node:)?(http|https|http2|net|tls|dgram)["']\s*\)|from\s+["']undici["']/;
  for (const f of SOURCES) if (clients.test(code(f.text)) && f.path !== WEBHOOK_MODULE) offenders.push(f.path);
  assert.deepEqual(offenders, []);
  const webhook = SOURCES.find((f) => f.path === WEBHOOK_MODULE);
  assert.ok(webhook, "the webhook module exists");
  assert.match(webhook.text, /from "node:https"/);
  assert.doesNotMatch(code(webhook.text), /\bfetch\s*\(/, "the webhook module connects to the vetted address, not through fetch");
  assert.match(code(webhook.text), /vetWebhookUrl\(/, "every attempt vets the address");
});

test("CR2-P1: deliverWebhook is called only by the morning brief's send job", () => {
  const callers = SOURCES.filter((f) => /\bdeliverWebhook\b/.test(code(f.text))).map((f) => f.path).sort();
  assert.deepEqual(callers, ["src/modules/scheduler-jobs/brief.ts", WEBHOOK_MODULE]);
});

/** Files that name a provider without calling it, and why. */
const NAMED_NOT_CALLED: Record<string, string> = {
  // The CSP lets the hand-over form open the user's own WhatsApp (wa.me, api.whatsapp.com) in their browser.
  "src/platform/security/headers.ts": "CSP form-action for the WhatsApp hand-over",
};

test("CR2-P1: no messaging or mail provider is named outside the account mail port", () => {
  const providers = /graph\.facebook\.com|api\.whatsapp|wa\.me\/api|api\.twilio\.com|nodemailer|@sendgrid|api\.sendgrid|api\.mailgun|smtp:\/\/|SendEmailCommand|SendRawEmail|api\.telegram\.org/i;
  const offenders = SOURCES.filter((f) => !f.path.startsWith("src/platform/account-mail/") && !Object.hasOwn(NAMED_NOT_CALLED, f.path) && providers.test(code(f.text))).map((f) => f.path);
  assert.deepEqual(offenders, []);
});
