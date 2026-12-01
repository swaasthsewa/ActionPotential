// Guard shared by the draft purposes (AC-R10.6b, AC-R10.6c, AC-R7.4).
// Input sources for a draft are confirmed facts only (id `fact:<id>`), plus `thread:<id>` when a real thread exists.
import type { PurposeInput } from "./index.ts";
import { copyProblem } from "./copy-check.ts";

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/**
 * No invented facts: the numbers in `body` that occur in no source text, in order. Shared by the guard below and the revival
 * preflight's "every number is in a source" check (CR1-R36.5), so the two cannot disagree.
 */
export function numbersNotInSources(body: string, sources: readonly { text: string }[]): string[] {
  const sourceText = sources.map((s) => s.text).join("\n");
  const missing: string[] = [];
  for (const n of body.match(/\d[\d,.]*/g) ?? []) {
    const bare = n.replace(/[.,]+$/, "");
    if (!sourceText.includes(bare)) missing.push(bare);
  }
  return missing;
}

export function draftGuard<O extends { body: string; evidence_refs: string[] }>(maxWords: number) {
  return (output: O, input: PurposeInput): string | null => {
    const body = output.body.trim();
    if (body.length === 0) return "draft body is empty";
    if (wordCount(body) > maxWords) return `draft is longer than ${maxWords} words`;
    const problem = copyProblem(body);
    if (problem) return `copy check: ${problem}`;
    if (output.evidence_refs.length === 0) return "draft cites no confirmed fact";
    const ids = new Set(input.sources.map((s) => s.id));
    for (const ref of output.evidence_refs) if (!ids.has(ref)) return `evidence ref ${ref} is not a confirmed fact given to the draft`;
    if (/^\s*re:/i.test(body) && !input.sources.some((s) => s.id.startsWith("thread:"))) return 'draft uses "Re:" without a thread';
    // No invented facts: every number in the body must occur in a source.
    const missing = numbersNotInSources(body, input.sources)[0];
    if (missing !== undefined) return `draft states "${missing}" which no confirmed fact contains`;
    return null;
  };
}
