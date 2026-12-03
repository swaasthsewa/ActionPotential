// Identity resolution for a person added by hand, the quick lead (CR-02 W2-C4; CR2-R20.2, CR2-P8). Pure: no I/O.
// A quick lead never joins an existing person on its own. When its email or phone is already held by someone, or the same
// name at the same organisation is already listed, the new person is made apart and the possible match waits on /review for a
// reviewer. The rules mirror the Identity_Resolver's (index.ts): an email or a phone in common is the strong sign, the same
// name at the same organisation the weak one (rule name_organisation); a name alone is not asked about.
// The reviewer's "Same person" is a Merge of two anchors (rule reviewed, value manual:<review item id>), which resolve carries
// over as it is (isManualMatchMerge), so it is undone like any other merge.
import { MANUAL_MATCH_PREFIX, normaliseEmail, normalisePhone, type IdentityPerson, type Merge } from "./index.ts";

export type ManualMatchKind = "email" | "phone" | "name_organisation";

/** Someone already in the workspace who may be the same person, as the store read them. */
export interface MatchCandidate {
  personId: string;
  name: string | null;
  organisation: string | null;
  status: "active" | "withdrawn";
  /** Normalised (lowercase) addresses and E.164 numbers this person holds. */
  emails: string[];
  phones: string[];
}

/** The new person's details, normalised (normaliseManualIdentity). */
export interface ManualIdentity {
  name: string;
  organisation: string | null;
  email: string | null;
  phone: string | null;
}

export interface PossibleMatch {
  personId: string;
  name: string | null;
  /** Why: the strong signs first (email, phone), then name_organisation. */
  kinds: ManualMatchKind[];
  status: "active" | "withdrawn";
}

const normText = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** The details as resolution compares them, or null for an email or phone that does not read as one. */
export function normaliseManualIdentity(i: { name: string; organisation?: string | null; email?: string | null; phone?: string | null }): ManualIdentity | null {
  const email = i.email ? normaliseEmail(i.email) : null;
  const phone = i.phone ? normalisePhone(i.phone) : null;
  if ((i.email && !email) || (i.phone && !phone)) return null;
  const organisation = (i.organisation ?? "").replace(/\s+/g, " ").trim();
  return { name: i.name.replace(/\s+/g, " ").trim(), organisation: organisation === "" ? null : organisation, email, phone };
}

const KIND_ORDER: Record<ManualMatchKind, number> = { email: 0, phone: 1, name_organisation: 2 };

/**
 * Every candidate the new person may be, strongest first, then by person id (so the order does not depend on the store's).
 * The first is the one the review item names.
 */
export function possibleMatches(input: ManualIdentity, candidates: readonly MatchCandidate[]): PossibleMatch[] {
  const name = normText(input.name);
  const org = normText(input.organisation);
  const byPerson = new Map<string, PossibleMatch>();
  for (const c of candidates) {
    const kinds: ManualMatchKind[] = [];
    if (input.email && c.emails.includes(input.email)) kinds.push("email");
    if (input.phone && c.phones.includes(input.phone)) kinds.push("phone");
    if (name !== "" && org !== "" && normText(c.name) === name && normText(c.organisation) === org) kinds.push("name_organisation");
    if (kinds.length === 0) continue;
    const prev = byPerson.get(c.personId);
    const all = [...new Set([...(prev?.kinds ?? []), ...kinds])].sort((a, b) => KIND_ORDER[a] - KIND_ORDER[b]);
    byPerson.set(c.personId, { personId: c.personId, name: c.name, kinds: all, status: c.status });
  }
  return [...byPerson.values()].sort((a, b) => KIND_ORDER[a.kinds[0]] - KIND_ORDER[b.kinds[0]] || (a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0));
}

/**
 * Which of the new person's contact details are held back because someone else holds them (identities are one per workspace):
 * they stay with that person and wait in the review item. The rest are stored on the new person.
 */
export function heldBack(input: ManualIdentity, matches: readonly PossibleMatch[]): { email: string | null; phone: string | null } {
  const kinds = new Set(matches.flatMap((m) => m.kinds));
  return { email: kinds.has("email") ? input.email : null, phone: kinds.has("phone") ? input.phone : null };
}

/** An IdentityPerson for a Merge snapshot of a person row (an anchor keeps its row id; a resolved person its p_<item> id). */
export function snapshotPerson(p: { id: string; name: string | null; organisation: string | null; emails: string[]; phones: string[]; sourceItemIds?: string[] }): IdentityPerson {
  return {
    id: p.id,
    name: p.name,
    organisation: p.organisation,
    emails: [...p.emails].sort(),
    phones: [...p.phones].sort(),
    facts: [],
    sourceItemIds: p.sourceItemIds ?? [`anchor:${p.id}`],
  };
}

/** The reviewer's "Same person" as a Merge: the existing person survives, the quick lead's person is merged into it. */
export function manualMatchMerge(i: { reviewItemId: string; seq: number; at: string; survivor: IdentityPerson; merged: IdentityPerson }): Merge {
  return {
    id: `merge_manual_${i.merged.id}`,
    seq: i.seq,
    survivorId: i.survivor.id,
    mergedId: i.merged.id,
    rule: "reviewed",
    value: `${MANUAL_MATCH_PREFIX}${i.reviewItemId}`,
    status: "applied",
    at: i.at,
    snapshot: { survivor: structuredClone(i.survivor), merged: structuredClone(i.merged) },
  };
}
