// imports.source values (W2-G5, CR2-R26.1). Pure and import-free, so views and the Worker's follow-through step can ask
// "is this a chat?" without loading the import flow. A pasted chat (source "paste", src/modules/imports/snippet.ts) is read
// like a WhatsApp export everywhere after the start: chat windows, the chat_extract purpose, interactions on WhatsApp, the
// inline number question and the import_existing_conversation basis on WhatsApp.

/** The kinds a file upload can be (POST /api/imports). */
export type FileImportKind = "whatsapp" | "mbox";
/** imports.source: a file kind, or "paste" for text pasted on /imports/new (importSnippet). */
export type ImportSourceKind = FileImportKind | "paste";
export const IMPORT_KINDS: readonly FileImportKind[] = ["whatsapp", "mbox"];
export const PASTE_SOURCE: "paste" & ImportSourceKind = "paste";
/** Sources whose Source_Items are chat windows: a WhatsApp export and a pasted chat. */
export const CHAT_SOURCES: readonly string[] = ["whatsapp", PASTE_SOURCE];
export const isChatSource = (source: string): boolean => CHAT_SOURCES.includes(source);
