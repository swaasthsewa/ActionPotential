// View-model for /imports/new (task 18.3, AC-R29.1, AC-R29.8, AC-R34.11). Pure: no I/O, no React.
// It tells the user what can be imported, the size limits and the data-responsibility notice, and maps the fixed error codes
// that POST /api/imports redirects with. Business cards come in through Expo Mode on an event, not here.
import { requireGrievanceContact, type WorkspaceSettings } from "./settings.ts";
import { EXPORT_HELP } from "./import-flows.ts";
import { RESPONSIBILITY_NOTICE, SIZE_LIMITS, type UploadKind } from "../modules/upload/index.ts";
import type { StartResult } from "../modules/imports/index.ts";

export interface ImportKindView {
  kind: UploadKind;
  label: string;
  how: string;
  limit: string;
  /** Whether this page can upload it. Cards are captured in Expo Mode. */
  uploadHere: boolean;
}

export interface ImportsNewView {
  sentence: string;
  kinds: ImportKindView[];
  notice: string;
  /** Plain statement of what works today. */
  availability: string;
  /** Android and iPhone export steps for the WhatsApp import (task 19.3). */
  exportHelp: { android: string; iphone: string };
  /** Set when imports cannot start until a grievance contact is saved (AC-R14.5). */
  blocked: { reason: string; href: string } | null;
  back: { label: string; href: string };
}

const MB = 1024 * 1024;
export const limitLabel = (bytes: number): string => `${Math.round(bytes / MB)} MB`;

const KINDS: { kind: UploadKind; label: string; how: string; uploadHere: boolean }[] = [
  { kind: "whatsapp", label: "WhatsApp chat", how: "In WhatsApp, open the chat, choose Export chat, and keep the .zip or .txt file.", uploadHere: true },
  { kind: "mbox", label: "Mailbox file", how: "Export a mailbox as an .mbox file from your mail app, or save one mail as an .eml file.", uploadHere: true },
  { kind: "image", label: "Photo of a business card", how: "Use Expo Mode on an event page to photograph cards at your booth.", uploadHere: false },
];

export function importsNewView(settings: Pick<WorkspaceSettings, "grievanceContact"> | null): ImportsNewView {
  const guard = requireGrievanceContact(settings);
  return {
    sentence: "Choose what you want to bring in",
    kinds: KINDS.map((k) => ({ ...k, limit: `Up to ${limitLabel(SIZE_LIMITS[k.kind])}` })),
    notice: RESPONSIBILITY_NOTICE,
    availability: "The file is checked and read when you send it, and the file itself is not kept. Only the text of the chat or mails is stored.",
    exportHelp: { ...EXPORT_HELP },
    blocked: guard.ok ? null : { reason: guard.reason, href: guard.href },
    back: { label: "Back to your imports", href: "/imports" },
  };
}

/** Every code POST /api/imports redirects with: each refusal of startImport (Upload_Service codes included) and the route's own. */
export type ImportErrorCode = Extract<StartResult, { ok: false }>["code"] | "no_file" | "grievance" | "unavailable";

/**
 * Fixed codes from POST /api/imports. Unknown codes show nothing, so no text from the URL reaches the page. Typed by
 * ImportErrorCode, so a new refusal code without plain-words text fails the typecheck (CR1-R6.3).
 */
export const IMPORT_ERRORS: Readonly<Record<ImportErrorCode, string>> = {
  kind: "Choose a WhatsApp chat or a mailbox file.",
  no_file: "Choose a file to send.",
  too_large: "That file is over the size limit shown above. Export a shorter period, or a chat without media.",
  empty: "That file is empty.",
  unsupported_type: "That file is not a chat export or a mailbox file.",
  type_mismatch: "That file does not look like the kind you chose. Check the choice and try again.",
  heic_unsupported: "That file is a HEIC photo, which is not read here. Choose a WhatsApp chat or a mailbox file.",
  zip_unreadable: "The .zip file could not be read. Export the chat again and try once more.",
  zip_path_traversal: "The .zip file holds a file outside its own folder, so it was not opened.",
  zip_expansion_bomb: "The .zip file would expand to far more than its size, so it was not opened.",
  zip64_unsupported: "This .zip format is not supported. Export the chat again as a .txt file.",
  unknown_file: "The file was not found. Send it again.",
  unreadable: "The file could not be read. Nothing was imported.",
  grievance: "Add a grievance contact in Settings before you add your first event or import.",
  unavailable: "The file could not be imported right now. Nothing was stored. Try again in a moment.",
};

export const importErrorText = (code: string | undefined): string | null => (code && Object.hasOwn(IMPORT_ERRORS, code) ? IMPORT_ERRORS[code as ImportErrorCode] : null);
