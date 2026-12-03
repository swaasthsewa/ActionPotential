// Which importer importSnippet uses in this process (W2-G5, CR2-R26.1), as composeDraft does with bindComposeDraft. The Web
// process binds one built on its own workspace transaction client (src/web-data.ts); when nothing is bound, the contract loads
// the Postgres default (snippet-pg.ts). Tests bind one on fakes and unbind it with null after.
// The contract takes only `{ text, photo? }` and a WorkspaceContext, so who pasted it rides beside the context (pastedBy), as
// the reminder contract's actingAs does: imports.started_by and the audit actor. Without it the import names no member, and
// the follow-through step records no basis (a receipt needs the member who imported the conversation).
// Types only from the contract, so this module and src/modules/imports/contracts.ts do not import each other at run time.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { SnippetInput } from "./contracts.ts";

/** `duplicate`: the same text was pasted before, so this is the earlier import and nothing new was stored (AC-P3). */
export interface SnippetResult {
  importId: string;
  duplicate: boolean;
}

export type SnippetImporter = (input: SnippetInput, ctx: WorkspaceContext) => Promise<SnippetResult>;
/** An importer, or `{ lazy }`: a factory called once, on the first paste (for a process whose pool is built on first use). */
export type SnippetImporterSource = SnippetImporter | { lazy: () => Promise<SnippetImporter> };

let bound: SnippetImporterSource | null = null;
let resolved: Promise<SnippetImporter> | null = null;

/** Binds the importer importSnippet uses in this process; null unbinds it. */
export function bindSnippetImporter(source: SnippetImporterSource | null): void {
  bound = source;
  resolved = null;
}

/** The bound importer, or null when this process bound none. A failed factory is tried again on the next paste. */
export function boundSnippetImporter(): Promise<SnippetImporter> | null {
  const b = bound;
  if (!b) return null;
  if (typeof b === "function") return Promise.resolve(b);
  resolved ??= b.lazy().catch((e: unknown) => {
    resolved = null;
    throw e;
  });
  return resolved;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pasters = new WeakMap<object, string>();

/**
 * A copy of `ctx` that names the member who pasted the text (members.id). The member is kept beside the object, not on it, so
 * the context's shape does not change. Anything that is not a member id is ignored.
 */
export function pastedBy<C extends WorkspaceContext>(ctx: C, memberId: string): C {
  const copy = { ...ctx };
  if (typeof memberId === "string" && UUID.test(memberId)) pasters.set(copy, memberId);
  return copy;
}

/** The member pastedBy attached to this context, or null. */
export const pasterOf = (ctx: WorkspaceContext): string | null => pasters.get(ctx) ?? null;

/** True when importSnippet answered with the earlier import of the same text. */
export const isDuplicateSnippet = (r: { importId: string }): boolean => (r as Partial<SnippetResult>).duplicate === true;
