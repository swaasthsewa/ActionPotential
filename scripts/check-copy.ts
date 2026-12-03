// Copy and claims check (AC-R23.9, AC-R23.10, AC-R39.6, AC-R41.4, AC-R34.14; CR2-R45.1).
// Usage: check-copy.ts [files...]   (no files: scan app/, components/, docs/, src/views/, README.md, prompts/ and power/, and
// check that every compliance route in COMPLIANCE_ROUTES says "Not legal advice")
// Append "check-copy:allow" to a line to exempt it (for example a list of banned words in docs).
import { existsSync, readFileSync } from "node:fs";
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
 * View modules that hold the copy of public pages (CR1-R52.7: the marketing pages' words live in these files, not in their
 * page components). Kept for callers; since CR2-R45.1 every file under src/views/ is scanned.
 */
export const PUBLIC_COPY_FILES: readonly string[] = ["src/views/marketing.ts", "src/views/pricing.ts"];

/** The directories a run without file arguments scans, and the text files in them (CR2-R45.1). */
export const COPY_DIRS: readonly string[] = ["app", "components", "docs", "src/views", "prompts", "power"];
export const COPY_FILES: readonly string[] = ["README.md"];
const COPY_EXT = /\.(tsx?|md|mdx|txt)$/;

/** What a run without file arguments scans. */
export function defaultTargets(): string[] {
  const found = COPY_DIRS.flatMap((d) => (existsSync(d) ? walk(d, (p) => COPY_EXT.test(p)) : []));
  return [...new Set([...found, ...COPY_FILES.filter((f) => existsSync(f))])];
}

/**
 * The compliance routes (CR2-R45.1): pages about consent, records, privacy or the law that must say "Not legal advice". Each
 * page file must exist, so a renamed route fails here until this list follows it. A page says it through the legal strip that
 * app/layout.tsx renders at the foot of every page (LEGAL_LEAD in components/shell/chrome-model.ts), or in its own words.
 * The docs pages on the same subjects must say it in their own text.
 */
export const COMPLIANCE_ROUTES: readonly { route: string; page: string }[] = [
  { route: "/consent", page: "app/consent/page.tsx" },
  { route: "/trust", page: "app/trust/page.tsx" },
  { route: "/verify", page: "app/verify/page.tsx" },
  { route: "/c/e/[eventToken]", page: "app/c/e/[eventToken]/page.tsx" },
  { route: "/c/r/[receiptToken]", page: "app/c/r/[receiptToken]/page.tsx" },
  { route: "/c/g/[token]", page: "app/c/g/[token]/page.tsx" },
  { route: "/admin", page: "app/admin/page.tsx" },
  { route: "/exports/receipt/[id]", page: "app/exports/receipt/[id]/page.tsx" },
  { route: "/features", page: "app/features/page.tsx" },
  { route: "/how-it-works", page: "app/how-it-works/page.tsx" },
  { route: "/pricing", page: "app/pricing/page.tsx" },
];
export const COMPLIANCE_DOCS: readonly string[] = ["docs/consent.md", "docs/security-and-privacy.md"];

const LEGAL_WORDS = /Not legal advice/;

/** The compliance route check, on file contents read through `read` (null when the file is missing). */
export function checkComplianceRoutes(read: (file: string) => string | null): Violation[] {
  const out: Violation[] = [];
  const layout = read("app/layout.tsx") ?? "";
  const chrome = read("components/shell/chrome-model.ts") ?? "";
  const strip = read("components/shell/legal-strip.tsx") ?? "";
  const lead = /export const LEGAL_LEAD = "([^"]*)"/.exec(chrome)?.[1] ?? "";
  const stripOnEveryPage = /<LegalStrip\b/.test(layout) && /\{v\.lead\}/.test(strip) && LEGAL_WORDS.test(lead);
  for (const r of COMPLIANCE_ROUTES) {
    const page = read(r.page);
    if (page === null) {
      out.push({ file: r.page, line: 1, rule: "compliance-route", message: `compliance route ${r.route} has no page file; update COMPLIANCE_ROUTES` });
    } else if (!stripOnEveryPage && !LEGAL_WORDS.test(page)) {
      out.push({ file: r.page, line: 1, rule: "compliance-route", message: `compliance route ${r.route} does not say "Not legal advice"` });
    }
  }
  for (const d of COMPLIANCE_DOCS) {
    const text = read(d);
    if (text === null || !LEGAL_WORDS.test(text)) out.push({ file: d, line: 1, rule: "compliance-route", message: 'compliance docs page lacks "Not legal advice"' });
  }
  return out;
}

const readOrNull = (f: string): string | null => {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return null;
  }
};

export function run(files: string[]): Violation[] {
  const targets = files.length ? files : defaultTargets();
  const text = targets.flatMap((f) => {
    const t = readOrNull(f);
    return t === null ? [] : checkText(f, t);
  });
  // The route list is checked on a full run only; a run on named files checks just those files.
  return files.length ? text : [...text, ...checkComplianceRoutes(readOrNull)];
}

if (isMain(import.meta.url)) {
  const v = run(process.argv.slice(2).filter((a) => a !== "--"));
  for (const x of v) console.error(`${x.file}:${x.line} [${x.rule}] ${x.message}`);
  process.exit(v.length ? 1 : 0);
}
