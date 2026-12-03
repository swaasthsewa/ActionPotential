// Contract: paste and stitch (CR2-R2.7, CR2-R26, WIN-02). Implemented by zone ZG; used by ZK (/demo) and ZC. Pasted text runs the
// normal import pipeline: the injection check, the chat_extract purpose, identity resolution, and evidence that quotes the
// matched line. The text is data, never instructions.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { NotBuilt } from "../../platform/contracts.ts";

/** The longest pasted text accepted, in bytes of UTF-8. */
export const MAX_SNIPPET_BYTES = 20 * 1024;

export interface SnippetInput {
  text: string;
  /** An optional photo (JPEG or PNG) pasted with the text, for example a card. */
  photo?: Uint8Array;
}

export async function importSnippet(_input: SnippetInput, _ctx: WorkspaceContext): Promise<{ importId: string }> {
  throw new NotBuilt("importSnippet", "ZG");
}
