// Copy and claims check (AC-R23.9, AC-R23.10, AC-R39.6, AC-R41.4, AC-R34.14).
// Usage: check-copy.ts [files...]   (no files: scan app/, components/ and docs/)
// Append "check-copy:allow" to a line to exempt it (for example a list of banned words in docs).
import { readFileSync } from "node:fs";
import { isMain, walk } from "./lib/files.ts";

export interface Violation {
  file: string;
  line: number;
  rule: string;
  message: string;
}

export const BANNED_WORDS: RegExp[] = [
  /\bguaranteed?\b/i,
  /100%/,
  /\brevolutionary\b/i,
  /\bgame[- ]changing\b/i,
  /\bskyrocket\w*/i,
  /\bunlock\w*/i,
  /\bsupercharg\w*/i,
  /\beffortless(ly)?\b/i,
  /(?<!\bnot )\bspam\b/i,
  /\blegally compliant\b/i,
  /\bcertified\b/i,
];

export const BANNED_CLAIMS: RegExp[] = [/DPDP certified/i, /100% compliant/i, /legally verified/i, /Consent Manager/];

export function checkText(file: string, text: string): Violation[] {
  const out: Violation[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.includes("check-copy:allow")) return;
    for (const re of BANNED_CLAIMS) {
      if (re.test(line)) out.push({ file, line: i + 1, rule: "claim", message: `banned claim ${re}` });
    }
    for (const re of BANNED_WORDS) {
      if (re.test(line)) out.push({ file, line: i + 1, rule: "word", message: `banned word ${re}` });
    }
  });
  const norm = file.replace(/\\/g, "/");
  if (/(^|\/)(compliance|privacy|consent-notice)[^/]*(\/|\.)/i.test(norm) && /\.(tsx|md|mdx)$/.test(norm)) {
    if (!/Not legal advice/.test(text)) {
      out.push({ file, line: 1, rule: "compliance-page", message: 'compliance page lacks "Not legal advice"' });
    }
  }
  const simulatedOutput =
    /\bsimulated (output|reply|message|response)\b/i.test(text) || (/simulat/i.test(norm) && /\.tsx$/.test(norm));
  if (simulatedOutput && !/\*Simulated\*|<Simulated\b/.test(text)) {
    out.push({ file, line: 1, rule: "simulated-label", message: "simulated output lacks the *Simulated* label" });
  }
  return out;
}

/**
 * View modules that hold the copy of public pages, scanned with app/, components/ and docs/ (CR1-R52.7: the marketing pages'
 * words live in these files, not in their page components).
 */
export const PUBLIC_COPY_FILES: readonly string[] = ["src/views/marketing.ts", "src/views/pricing.ts"];

/** What a run without file arguments scans. */
export function defaultTargets(): string[] {
  return [...["app", "components", "docs"].flatMap((d) => walk(d, (p) => /\.(tsx?|md|mdx)$/.test(p))), ...PUBLIC_COPY_FILES];
}

export function run(files: string[]): Violation[] {
  const targets = files.length ? files : defaultTargets();
  return targets.flatMap((f) => {
    try {
      return checkText(f, readFileSync(f, "utf8"));
    } catch {
      return [];
    }
  });
}

if (isMain(import.meta.url)) {
  const v = run(process.argv.slice(2).filter((a) => a !== "--"));
  for (const x of v) console.error(`${x.file}:${x.line} [${x.rule}] ${x.message}`);
  process.exit(v.length ? 1 : 0);
}
