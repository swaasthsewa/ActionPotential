// Contract: paste and stitch (CR2-R2.7, CR2-R26, WIN-02). Implemented by zone ZG; used by ZK (/demo) and ZC. Pasted text runs the
// normal import pipeline: the injection check, the chat_extract purpose, identity resolution, and evidence that quotes the
// matched line. The text is data, never instructions.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { boundSnippetImporter } from "./snippet-bind.ts";

/** The longest pasted text accepted, in bytes of UTF-8. */
export const MAX_SNIPPET_BYTES = 20 * 1024;

export interface SnippetInput {
  text: string;
  /** An optional photo (JPEG or PNG) pasted with the text, for example a card. */
  photo?: Uint8Array;
}

/**
 * Built by ZG in W2-G5 (src/modules/imports/snippet.ts): the importer this process bound with bindSnippetImporter
 * (snippet-bind.ts), or the Postgres default (snippet-pg.ts), loaded only when nothing is bound. Name the member who pasted
 * with `pastedBy(ctx, memberId)` from snippet-bind.ts. The same text again answers with the earlier import (AC-P3;
 * `isDuplicateSnippet`). A refusal throws SnippetRefused (fixed words, snippet.ts), and a hard plan limit LimitRefused;
 * nothing is stored then. A photo is refused for now.
 */
export async function importSnippet(input: SnippetInput, ctx: WorkspaceContext): Promise<{ importId: string }> {
  const run = boundSnippetImporter() ?? (await import("./snippet-pg.ts")).defaultPgSnippetImporter();
  return (await run)(input, ctx);
}
