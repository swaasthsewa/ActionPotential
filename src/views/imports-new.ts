// View-model for /imports/new (task 18.3, AC-R29.1, AC-R29.8, AC-R34.11). Pure: no I/O, no React.
// UNVERIFIED under Next.js. It tells the user what can be imported, the size limits and the data-responsibility notice. The
// browser upload itself is not switched on: the Web process has no storage adapter and no import-start path yet (docs/decisions.md).
import { RESPONSIBILITY_NOTICE, SIZE_LIMITS, type UploadKind } from "../modules/upload/index.ts";

export interface ImportKindView {
  kind: UploadKind;
  label: string;
  how: string;
  limit: string;
}

export interface ImportsNewView {
  sentence: string;
  kinds: ImportKindView[];
  notice: string;
  /** Plain statement of what works today. */
  availability: string;
  back: { label: string; href: string };
}

const MB = 1024 * 1024;
export const limitLabel = (bytes: number): string => `${Math.round(bytes / MB)} MB`;

const KINDS: { kind: UploadKind; label: string; how: string }[] = [
  { kind: "whatsapp", label: "WhatsApp chat", how: "In WhatsApp, open the chat, choose Export chat, and keep the .zip or .txt file." },
  { kind: "mbox", label: "Mailbox file", how: "Export a mailbox as an .mbox file from your mail app." },
  { kind: "image", label: "Photo of a business card", how: "A clear photo in JPEG, PNG or HEIC format." },
];

export function importsNewView(): ImportsNewView {
  return {
    sentence: "Choose what you want to bring in",
    kinds: KINDS.map((k) => ({ ...k, limit: `Up to ${limitLabel(SIZE_LIMITS[k.kind])}` })),
    notice: RESPONSIBILITY_NOTICE,
    availability: "Sending a file from the browser is not switched on yet. Nothing has been uploaded.",
    back: { label: "Back to your imports", href: "/imports" },
  };
}
