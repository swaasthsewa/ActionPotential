// Copy check for model-written drafts (AC-R10.6c, AC-R11). The banned lists copy scripts/check-copy.ts
// (app code cannot import scripts); tests/unit/ai-prompts.test.ts fails if they drift apart.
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

/** Draft rules: no invented urgency, and no blaming the person for silence. */
export const DRAFT_RULES: [string, RegExp][] = [
  ["urgency", /\b(last chance|act now|hurry|limited time|only today|expires? (soon|today)|before it'?s too late)\b/i],
  ["silence-blame", /\b(you (never|did not|didn'?t) (reply|replied|respond|responded)|you ignored|no response from you|haven'?t heard (back )?from you)\b/i],
];

/** Returns the first problem found in a draft body, or null. */
export function copyProblem(text: string): string | null {
  for (const re of BANNED_CLAIMS) if (re.test(text)) return `banned claim ${re}`;
  for (const re of BANNED_WORDS) if (re.test(text)) return `banned word ${re}`;
  for (const [name, re] of DRAFT_RULES) if (re.test(text)) return `draft rule ${name}`;
  return null;
}
