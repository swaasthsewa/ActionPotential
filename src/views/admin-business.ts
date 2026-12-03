// View-model and owner action of the /admin Business details tab (CR-02 task W2-J6; CR2-R30.3, CR2-P3). Pure: the store is
// injected (src/ops/own-workspace-pg.ts on the Web's workspace client). The owner lists the business's own phones, emails,
// GSTIN and SKU codes; a draft may state them without a source (ownIdentifiers in src/ops/contracts.ts feeds the number
// check). Each add or remove posts to /api/admin/business, which answers 303 to /admin?tab=business with a fixed ?saved= or
// ?error= code; the codes map to fixed words here, so no text from the URL is shown. Every change writes an audit row.
import type { Role } from "../platform/auth/roles.ts";
import { isOwnKind, OWN_KINDS, OWN_MAX_PER_KIND, parseOwnValue, SKU_MAX, type OwnIdentifierRow, type OwnKind } from "../ops/own-identifiers.ts";
import type { OwnWorkspaceStore } from "../ops/own-workspace-pg.ts";
import { adminTabHref } from "./admin-hrefs.ts";
import { phoneWords } from "./passport.ts";

export const BUSINESS_HREF = adminTabHref("business");
export const BUSINESS_ACTION = "/api/admin/business";

export const BUSINESS_INTRO =
  "Your business's own phone numbers, email addresses, GSTIN and product codes. A draft may mention these without a source. Any other number in a draft still needs a source, or the draft is held back for you to check. The first two phone numbers and email addresses also go on the contact card visitors can save from your booth form.";

export interface KindInfo {
  heading: string;
  /** The add field's label. */
  label: string;
  hint: string;
  empty: string;
  inputType: "tel" | "email" | "text";
  maxLength: number;
}

export const KIND_INFO: Readonly<Record<OwnKind, KindInfo>> = {
  phone: {
    heading: "Phone numbers",
    label: "Add a phone number",
    hint: "A 10-digit Indian mobile number, or a number with its country code, for example +91 99999 01001.",
    empty: "No phone number yet.",
    inputType: "tel",
    maxLength: 20,
  },
  email: {
    heading: "Email addresses",
    label: "Add an email address",
    hint: "For example sales@example.com. Stored in lower case.",
    empty: "No email address yet.",
    inputType: "email",
    maxLength: 254,
  },
  gstin: {
    heading: "GSTIN",
    label: "Add a GSTIN",
    hint: "15 characters, for example 27AAAAA0000A1Z5. Spaces are dropped and letters are stored in capitals.",
    empty: "No GSTIN yet.",
    inputType: "text",
    maxLength: 20,
  },
  sku: {
    heading: "Product codes (SKU)",
    label: "Add a product code",
    hint: `1 to ${SKU_MAX} characters on one line, kept exactly as you type it.`,
    empty: "No product code yet.",
    inputType: "text",
    maxLength: SKU_MAX,
  },
};

export const BUSINESS_RESULTS = {
  added: { kind: "status", text: "Added. Drafts may now mention it without a source." },
  removed: { kind: "status", text: "Removed. A draft that mentions it now needs a source again." },
  bad_phone: { kind: "alert", text: "That is not a phone number we can read. Use a 10-digit Indian mobile number or add the country code. Nothing was added." },
  bad_email: { kind: "alert", text: "That is not an email address we can read. Nothing was added." },
  bad_gstin: { kind: "alert", text: "A GSTIN has 15 characters: 2 digits, 5 letters, 4 digits, a letter, a digit or letter, Z, and a digit or letter. Nothing was added." },
  bad_sku: { kind: "alert", text: `A product code has 1 to ${SKU_MAX} characters on one line. Nothing was added.` },
  duplicate: { kind: "alert", text: "That one is on the list already. Nothing was added." },
  too_many: { kind: "alert", text: `Each list holds up to ${OWN_MAX_PER_KIND} entries. Remove one first. Nothing was added.` },
  not_found: { kind: "alert", text: "That entry is not on the list any more. Nothing was changed." },
  bad_request: { kind: "alert", text: "The form could not be read. Nothing was changed. Try again." },
  unavailable: { kind: "alert", text: "The list could not be changed right now. Nothing was changed. Try again in a moment." },
} as const satisfies Record<string, { kind: "status" | "alert"; text: string }>;
export type BusinessResult = keyof typeof BUSINESS_RESULTS;

/** The notice for ?error= or ?saved=; an unknown code shows nothing. */
export function businessNotice(q: { saved?: string; error?: string }): { kind: "status" | "alert"; text: string } | null {
  for (const code of [q.error, q.saved]) if (code && Object.hasOwn(BUSINESS_RESULTS, code)) return BUSINESS_RESULTS[code as BusinessResult];
  return null;
}

export const businessResultHref = (code: BusinessResult): string =>
  BUSINESS_RESULTS[code].kind === "status" ? adminTabHref("business", { saved: code }) : adminTabHref("business", { error: code });

export interface BusinessItemView {
  id: string;
  /** As shown: a phone in groups (+91 99999 01001), anything else as stored. */
  display: string;
}

export interface BusinessSectionView extends KindInfo {
  kind: OwnKind;
  items: BusinessItemView[];
  /** False at OWN_MAX_PER_KIND entries: the add form says the list is full instead. */
  canAdd: boolean;
}

export interface BusinessTabView {
  sentence: string;
  sections: BusinessSectionView[];
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function businessView(rows: readonly OwnIdentifierRow[]): BusinessTabView {
  const sections = OWN_KINDS.map((kind): BusinessSectionView => {
    const items = rows.filter((r) => r.kind === kind).map((r) => ({ id: r.id, display: kind === "phone" ? phoneWords(r.value) : r.value }));
    return { kind, ...KIND_INFO[kind], items, canAdd: items.length < OWN_MAX_PER_KIND };
  });
  const sentence =
    rows.length === 0
      ? "Nothing listed yet. Add the phone numbers, emails, GSTIN and product codes your drafts may mention."
      : `${plural(rows.length, "entry", "entries")} listed. Drafts may mention ${rows.length === 1 ? "it" : "them"} without a source.`;
  return { sentence, sections };
}

export interface BusinessSession {
  workspaceId: string;
  memberId: string;
  role: Role;
}

/**
 * POST /api/admin/business: add (kind and value) or remove (id). Staff are sent to /admin, which shows the owner-only refusal.
 * Returns where to send the browser.
 */
export async function businessAction(
  store: Pick<OwnWorkspaceStore, "addOwn" | "removeOwn">,
  session: BusinessSession,
  form: { action?: string; kind?: string; value?: string; id?: string },
): Promise<string> {
  if (session.role !== "owner") return "/admin";
  if (form.action === "add") {
    if (!isOwnKind(form.kind)) return businessResultHref("bad_request");
    const parsed = parseOwnValue(form.kind, form.value);
    if (!parsed.ok) return businessResultHref(parsed.error);
    const r = await store.addOwn(session.workspaceId, session.memberId, form.kind, parsed.value);
    return businessResultHref(r.ok ? "added" : r.code);
  }
  if (form.action === "remove") {
    const id = form.id ?? "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return businessResultHref("bad_request");
    const r = await store.removeOwn(session.workspaceId, session.memberId, id.toLowerCase());
    return businessResultHref(r.ok ? "removed" : r.code);
  }
  return businessResultHref("bad_request");
}
