// Guard shared by the draft purposes (AC-R10.6b, AC-R10.6c, AC-R7.4).
// Input sources for a draft are confirmed facts only (id `fact:<id>`), plus `thread:<id>` when a real thread exists.
import type { PurposeInput } from "./index.ts";
import { copyProblem } from "./copy-check.ts";

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/**
 * Source ids that frame a draft but are not evidence for a number (CR1-R36.4, CR1-R38.2): `context:` items (the stall reason
 * code and the user's own "why now" reason, which is user text) and `style:` items (the user's writing style). A number the
 * user types into the reason is therefore not grounded by that reason; it must come from a fact, a quote or a real thread.
 */
const NOT_NUMBER_EVIDENCE = /^(?:context|style):/;

/** True when a source may ground a number in a draft: every source except the framing ones above. */
export const isNumberEvidence = (s: { id?: string }): boolean => !NOT_NUMBER_EVIDENCE.test(s.id ?? "");

/** The sources that may ground a number, in order. The DraftService stores these with an AI-written draft. */
export function numberEvidence<S extends { id?: string; text: string }>(sources: readonly S[]): S[] {
  return sources.filter(isNumberEvidence);
}

/** The numbers written in a text, in order, without trailing commas or full stops ("Rs 2,00,000." gives "2,00,000"). */
export function numbersIn(text: string): string[] {
  return (text.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[.,]+$/, ""));
}

/**
 * No invented facts: the numbers in `body` that occur in no evidence source, in order. Framing sources (`context:`, `style:`)
 * never count. Shared by the guard below, the revival preflight's "every number is in a source" check (CR1-R36.5), the
 * DraftService's approve and edit, and the Approval desk's live check (CR1-R38.2), so none of them can disagree.
 */
export function numbersNotInSources(body: string, sources: readonly { id?: string; text: string }[]): string[] {
  const sourceText = numberEvidence(sources).map((s) => s.text).join("\n");
  return numbersIn(body).filter((n) => !sourceText.includes(n));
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
