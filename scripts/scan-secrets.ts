// Secret and personal-data scan (AC-R23.8, AC-R17.9, AC-R27.4; CR2-R45.2).
// Usage: scan-secrets.ts [--staged | --tree | files...]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isMain, walk } from "./lib/files.ts";

export interface Finding {
  file: string;
  line: number;
  rule: string;
}

const SECRET_PATTERNS: [string, RegExp][] = [
  ["aws-access-key", /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["openai-style-key", /\bsk-[A-Za-z0-9_-]{20,}/],
  ["github-token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["slack-token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["private-key", /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY/],
  ["generic-secret", /\b(api[_-]?key|secret|token|password|passwd)\b["']?\s*[:=]\s*["'][A-Za-z0-9/+_=.-]{16,}["']/i],
];

// Reserved ranges for fixtures and seed data: phone numbers +91 99999 0xxxx (and +1 555 01xx),
// email domains example.com, example.org, example.net and the .test, .example, .invalid, .localhost TLDs.
const PHONE = /(?:\+91[\s-]?|\b0)?\b[6-9]\d{4}[\s-]?\d{5}\b/g;
const RESERVED_PHONE = /^(?:\+91[\s-]?|0)?99999[\s-]?0\d{4}$/;
const EMAIL = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const RESERVED_DOMAIN = /(^|\.)(example\.(com|org|net)|[a-z0-9-]+\.(test|example|invalid|localhost)|test|example|invalid|localhost)$/i;

/**
 * The parts of a line that name a secret without holding one: a `process.env.NAME` read, a CI `${{ ... }}` expression and a
 * shell `${NAME}` or `$NAME` at the end of the line. Only these spans are blanked before the secret patterns run, so a real
 * key on the same line is still found (CR2-R45.2).
 */
const ENV_SPANS = /process\.env\.[A-Za-z_][A-Za-z0-9_]*|process\.env\[[^\]]*\]|\$\{\{[^}]*\}\}|\$\{?[A-Z_][A-Z0-9_]*\}?\s*$/g;

export const withoutEnvSpans = (line: string): string => line.replace(ENV_SPANS, (m) => " ".repeat(m.length));

/**
 * A password inside a URL (a scheme, then a user and password before the "@" of the host). It is not reported when the password is a variable or a placeholder
 * (`${X}`, `$X`, `<password>`, `***`), or when the host is the loopback or a reserved name (local and CI databases only).
 */
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*):\/\/([^\s/:@'"`]+):([^\s@/'"`]+)@([^\s/:'"`?#]+)/gi;
const PLACEHOLDER_PASSWORD = /^(\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|<[^>]+>|\*+|x+|\.\.\.)$/i;
const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0|host\.docker\.internal|postgres|db)$/i;

export function urlCredentialFindings(line: string): number {
  let n = 0;
  for (const m of line.matchAll(URL_CREDENTIALS)) {
    const [, , , password, host] = m;
    if (PLACEHOLDER_PASSWORD.test(password) || LOCAL_HOST.test(host) || RESERVED_DOMAIN.test(host)) continue;
    n++;
  }
  return n;
}

const isPiiPath = (f: string) => /(^|\/)(tests\/fixtures|seed)\//.test(f.replace(/\\/g, "/"));

export function scanLine(file: string, lineNo: number, line: string): Finding[] {
  const out: Finding[] = [];
  const checked = withoutEnvSpans(line);
  for (const [rule, re] of SECRET_PATTERNS) if (re.test(checked)) out.push({ file, line: lineNo, rule });
  if (urlCredentialFindings(checked) > 0) out.push({ file, line: lineNo, rule: "url-password" });
  if (isPiiPath(file)) {
    for (const m of line.matchAll(PHONE)) {
      if (!RESERVED_PHONE.test(m[0].trim())) out.push({ file, line: lineNo, rule: "non-reserved-phone" });
    }
    for (const m of line.matchAll(EMAIL)) {
      if (!RESERVED_DOMAIN.test(m[1])) out.push({ file, line: lineNo, rule: "non-reserved-email-domain" });
    }
  }
  return out;
}

export function scanText(file: string, text: string): Finding[] {
  return text.split(/\r?\n/).flatMap((l, i) => scanLine(file, i + 1, l));
}

/** Parse `git diff --cached -U0` output into added lines. */
export function scanDiff(diff: string): Finding[] {
  const out: Finding[] = [];
  let file = "";
  let n = 0;
  for (const l of diff.split(/\r?\n/)) {
    if (l.startsWith("+++ ")) file = l.slice(4).replace(/^b\//, "");
    else if (l.startsWith("@@")) n = Number(/\+(\d+)/.exec(l)?.[1] ?? 0) - 1;
    else if (l.startsWith("+")) {
      n++;
      if (file !== "/dev/null") out.push(...scanLine(file, n, l.slice(1)));
    }
  }
  return out;
}

export function scanFiles(files: string[]): Finding[] {
  return files.flatMap((f) => {
    try {
      return scanText(f, readFileSync(f, "utf8"));
    } catch {
      return [];
    }
  });
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  let findings: Finding[];
  if (args.includes("--staged")) {
    findings = scanDiff(execFileSync("git", ["diff", "--cached", "-U0", "--no-color"], { encoding: "utf8" }));
  } else if (args.length && !args.includes("--tree")) {
    findings = scanFiles(args);
  } else {
    findings = scanFiles(walk(".", (p) => !/\.(png|jpe?g|gif|ico|pdf|lock)$/.test(p) && !/package-lock\.json$/.test(p)));
  }
  for (const f of findings) console.error(`${f.file}:${f.line} [${f.rule}]`);
  process.exit(findings.length ? 1 : 0);
}
