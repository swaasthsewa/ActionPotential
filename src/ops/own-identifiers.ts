// The business's own identifiers (CR-02 task W2-J6; CR2-R30.3, CR2-P3): phones, emails, GSTINs and SKU codes the owner lists
// on the Business details tab of /admin. A draft may state them without a source (the number check of src/modules/drafts and
// src/platform/ai-gateway/draft-guard.ts reads them through ownIdentifiers in src/ops/contracts.ts). Pure; the Postgres store
// is src/ops/own-workspace-pg.ts (workspace_own_identifiers, migration 0040).
//   phone  E.164 through the people normaliser (src/modules/identity: a bare 10-digit number is read as Indian, +91)
//   email  lower case, one @ and a dot in the domain, at most 254 characters
//   gstin  15 characters: 2-digit state code, the 10-character PAN, the entity digit, Z, and the check character; spaces are
//          dropped and letters upper-cased. The format is checked, not the check character.
//   sku    1 to 40 characters on one line, kept as typed (trimmed)
import { normaliseEmail, normalisePhone } from "../modules/identity/index.ts";
import type { OwnIdentifiers } from "./contracts.ts";

export const OWN_KINDS = ["phone", "email", "gstin", "sku"] as const;
export type OwnKind = (typeof OWN_KINDS)[number];

export const isOwnKind = (v: unknown): v is OwnKind => typeof v === "string" && (OWN_KINDS as readonly string[]).includes(v);

/** At most this many values of each kind per workspace. */
export const OWN_MAX_PER_KIND = 50;
export const SKU_MAX = 40;
export const EMAIL_MAX = 254;
/** The longest raw value read from the form, before normalising. */
export const RAW_MAX = 300;

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

export type OwnParse = { ok: true; value: string } | { ok: false; error: `bad_${OwnKind}` };

/** The value as stored, or the kind's error code. */
export function parseOwnValue(kind: OwnKind, raw: string | undefined): OwnParse {
  const bad = { ok: false, error: `bad_${kind}` } as const;
  const v = (raw ?? "").trim();
  if (v === "" || v.length > RAW_MAX || CONTROL.test(v)) return bad;
  switch (kind) {
    case "phone": {
      const p = normalisePhone(v);
      return p ? { ok: true, value: p } : bad;
    }
    case "email": {
      const e = normaliseEmail(v);
      return e && e.length <= EMAIL_MAX ? { ok: true, value: e } : bad;
    }
    case "gstin": {
      const g = v.replace(/[\s-]+/g, "").toUpperCase();
      return GSTIN.test(g) ? { ok: true, value: g } : bad;
    }
    case "sku":
      return v.length <= SKU_MAX ? { ok: true, value: v } : bad;
  }
}

export interface OwnIdentifierRow {
  id: string;
  kind: OwnKind;
  value: string;
  createdAt: string;
}

/** Rows grouped as the contract answers them, each list in the order given. */
export function groupOwn(rows: readonly Pick<OwnIdentifierRow, "kind" | "value">[]): OwnIdentifiers {
  const out: OwnIdentifiers = { phones: [], emails: [], gstins: [], skus: [] };
  for (const r of rows) {
    if (r.kind === "phone") out.phones.push(r.value);
    else if (r.kind === "email") out.emails.push(r.value);
    else if (r.kind === "gstin") out.gstins.push(r.value);
    else out.skus.push(r.value);
  }
  return out;
}

export type AddOwnResult = { ok: true; id: string } | { ok: false; code: "duplicate" | "too_many" };
export type RemoveOwnResult = { ok: true } | { ok: false; code: "not_found" };
