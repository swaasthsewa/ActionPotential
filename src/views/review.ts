// View-model for /review (task 17.4, AC-R7.1 to AC-R7.4, AC-R31.2, AC-R31.6, AC-R46.4, AC-R35.1). Pure: no I/O, no React.
// UNVERIFIED under Next.js. The actions (confirm, edit, reject, merge, accept all) post to /api/review; reviewAction below
// checks the form and calls the ReviewActionStore (src/views/review-actions-store.ts), which writes the audit log.
import type { WorkspaceContext } from "../platform/clock/index.ts";
import type { IdentityPerson, IdentityState } from "../modules/identity/index.ts";
import { sourceLabel, type PageState } from "./imports.ts";
import { ADD_PERSON } from "./people.ts";
import type { BadgeKind } from "../../components/shell-model.ts";
import { pendingViaOf, type PendingVia } from "../modules/identity/pending-match.ts";

export type ReviewReasonCode = "low_confidence" | "flagged_source" | "extraction_refused";

export interface ReviewRecord {
  id: string;
  importId: string;
  /** imports.source of that import, or null when the import is not in this Workspace. */
  importSource: string | null;
  reason: string;
  detail: string;
  /** The Fact behind a low-confidence item. */
  /** `simulated`: facts.simulated, a Simulator port wrote the Fact (CR1-R14.1). Absent reads as false. */
  fact: { kind: string; value: string; quote: string | null; confidence: string | null; status: string | null; simulated?: boolean } | null;
}

export interface ReviewRowView {
  id: string;
  reasonLabel: string;
  /** The item's status (CR1-R12.1): treated as true, needs review, held back or could not be read. */
  badge: BadgeKind;
  /** Why the item is here, in plain words. */
  detail: string;
  importLabel: string;
  importHref: string | null;
  /** A Fact shows as true only once confirmed or high confidence (AC-R7.4). */
  fact: { label: string; value: string; trusted: boolean; simulated: boolean } | null;
  /** The words from the source behind the proposal (AC-R46.4). */
  evidence: string | null;
  /** Which buttons the row offers (AC-R7.2). An item with no Fact can only be dismissed. */
  actions: { confirm: boolean; edit: boolean; reject: boolean; rejectLabel: string };
}

export interface DuplicatePersonView {
  name: string;
  lines: string[];
}

/** A possible duplicate: two people the Identity_Resolver would not merge on its own (AC-R8.5, AC-R7.1). */
export interface DuplicateRowView {
  proposalId: string;
  reasonLabel: string;
  badge: BadgeKind;
  detail: string;
  /** The shared value behind the proposal (AC-R7.2 Evidence). */
  evidence: string;
  people: [DuplicatePersonView, DuplicatePersonView];
}

/** One Import with high-confidence Facts not yet confirmed (AC-R7.3). */
export interface AcceptAllView {
  importId: string;
  sentence: string;
  buttonLabel: string;
}

export interface ReviewPageView {
  state: PageState;
  sentence: string;
  rows: ReviewRowView[];
  duplicates: DuplicateRowView[];
  /**
   * New people whose email or phone someone already has: a quick lead (CR2-R20.2), a booth form, a booth handshake answer or a
   * card (CR2-R34.1). One decision each; nothing is merged or re-activated before it.
   */
  matches: PendingMatchRowView[];
  acceptAll: AcceptAllView[];
  action: { label: string; href: string } | null;
  /** The empty state's second button: add a person by hand (CR2-R20.5). */
  addPerson: { label: string; href: string } | null;
}

export const REASON_LABELS: Record<ReviewReasonCode, string> = {
  low_confidence: "Not sure about this detail",
  flagged_source: "This item was held back",
  extraction_refused: "This item could not be read",
};
export const FACT_LABELS: Record<string, string> = {
  name: "Name",
  person: "Person",
  email: "Email address",
  phone: "Phone number",
  organisation: "Organisation",
  title: "Job title",
  role: "Role",
  need: "Need",
  price: "Price",
  promise: "Promise",
  objection: "Objection",
};
const MAX_TEXT = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clip = (s: string): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}...` : t;
};

/** A Fact reads as treated as true or needing review; an item without one was held back or could not be read. */
export function reviewBadge(r: ReviewRecord, trusted: boolean): BadgeKind {
  if (r.fact) return trusted ? "fact_trusted" : "needs_review";
  if (r.reason === "flagged_source") return "held_back";
  return r.reason === "extraction_refused" ? "unreadable" : "needs_review";
}

export function reviewRow(r: ReviewRecord): ReviewRowView {
  const trusted = r.fact !== null && (r.fact.status === "confirmed" || r.fact.confidence === "high");
  return {
    id: r.id,
    reasonLabel: REASON_LABELS[r.reason as ReviewReasonCode] ?? "Needs a look",
    badge: reviewBadge(r, trusted),
    detail: clip(r.detail),
    importLabel: r.importSource ? sourceLabel(r.importSource) : "An import",
    importHref: r.importSource && UUID.test(r.importId) ? `/imports/${encodeURIComponent(r.importId)}` : null,
    fact: r.fact ? { label: FACT_LABELS[r.fact.kind] ?? "Detail", value: clip(r.fact.value), trusted, simulated: r.fact.simulated === true } : null,
    evidence: r.fact?.quote ? clip(r.fact.quote) : null,
    actions: r.fact
      ? { confirm: true, edit: true, reject: true, rejectLabel: "Reject" }
      : { confirm: false, edit: false, reject: true, rejectLabel: "Dismiss" },
  };
}

// ---- Possible duplicates ----

export interface DuplicateRecord {
  proposalId: string;
  rule: string;
  value: string;
  people: [IdentityPerson, IdentityPerson];
}

const DUPLICATE_DETAIL: Record<string, string> = {
  name_organisation: "Same name at the same organisation, but no shared email address or phone number.",
  role_email: "They share a team address such as info@, which many people use, so they were not merged.",
  shared_phone_many_names: "They share a phone number used by several names, so they were not merged.",
  same_name: "Same name, but no shared email address or phone number, so they were not merged.",
};

/** Open identity proposals whose two people still exist, minus those a reviewer already merged or rejected. */
export function duplicateRecords(state: IdentityState, decided: ReadonlySet<string>): DuplicateRecord[] {
  const byId = new Map(state.people.map((p) => [p.id, p]));
  const out: DuplicateRecord[] = [];
  for (const pr of state.proposals) {
    if (decided.has(pr.id)) continue;
    const a = byId.get(pr.personIds[0]);
    const b = byId.get(pr.personIds[1]);
    if (a && b && a.id !== b.id) out.push({ proposalId: pr.id, rule: pr.rule, value: pr.value, people: [a, b] });
  }
  return out;
}

/** A person only named in someone else's message shows where they were named (identityItems keeps it as `mentioned_in`). */
const personView = (p: IdentityPerson): DuplicatePersonView => ({
  name: clip(p.name ?? "No name"),
  lines: [
    p.organisation,
    ...p.emails,
    ...p.phones,
    ...(p.mentionOnly ? p.facts.filter((f) => f.kind === "mentioned_in").slice(0, 2).map((f) => `Named in a message: ${f.value}`) : []),
  ]
    .filter((x): x is string => typeof x === "string" && x.trim() !== "")
    .slice(0, 6)
    .map(clip),
});

export function duplicateRow(d: DuplicateRecord): DuplicateRowView {
  // The name_organisation key is "name|organisation"; show it as words.
  const evidence = d.rule === "name_organisation" ? d.value.split("|").join(" at ") : d.rule === "same_name" ? `Both are called ${d.people[0].name ?? d.value}` : d.value;
  return {
    proposalId: d.proposalId,
    reasonLabel: "These may be the same person",
    badge: "possible_duplicate",
    detail: DUPLICATE_DETAIL[d.rule] ?? "These two may be the same person.",
    evidence: clip(evidence),
    people: [personView(d.people[0]), personView(d.people[1])],
  };
}

// ---- Possible matches of a new person (CR-02 W2-C4 and W3-C8; CR2-R20.2, CR2-R34.1, CR2-P8) ----

export type PendingMatchKind = "email" | "phone" | "name_organisation";

/** One side of a possible match, as the store read it. */
export interface PendingMatchPerson {
  id: string;
  name: string;
  organisation: string | null;
  status: "active" | "withdrawn";
  emails: string[];
  phones: string[];
  /** Marked as under 18 (people.minor_flag). Absent reads as false. */
  minor?: boolean;
}

/** An open review item for a new person's possible match (review_items reason possible_duplicate, import_ref "manual"). */
export interface PendingMatchRecord {
  itemId: string;
  /** ISO time the person was added. */
  at: string;
  kinds: PendingMatchKind[];
  added: PendingMatchPerson;
  existing: PendingMatchPerson;
  /** Where the new person came from (W3-C8). Absent reads as a quick lead. */
  via?: PendingVia;
  /** The new person holds the visitor's own answer (a self_qr receipt from the booth form or the handshake). */
  selfConsent?: boolean;
}

export interface PendingMatchRowView {
  itemId: string;
  reasonLabel: string;
  badge: BadgeKind;
  detail: string;
  /** What was not done while the item waits. */
  held: string;
  people: [DuplicatePersonView & { href: string | null; role: string }, DuplicatePersonView & { href: string | null; role: string }];
  /** Null when "Same person" is not offered: the person who was already there is marked as under 18 (CR2-P5). */
  sameLabel: string | null;
  keepLabel: string;
}

const MATCH_KIND_WORDS: Record<PendingMatchKind, string> = {
  email: "the same email address",
  phone: "the same phone number",
  name_organisation: "the same name at the same organisation",
};
export const PENDING_MATCH_LABEL = "Added by hand: this may be someone you already have";
export const PENDING_MATCH_HELD = "No consent was recorded and no draft was made for the new person while this waits. Their matching details stay with the person who already had them.";
/** A person who withdrew is not named again (AC-R12.4a): the row says so and shows none of their details. */
export const WITHDRAWN_MATCH_NAME = "A person who withdrew";

/** The words of each path (W3-C8). The quick lead's are the W2-C4 words above. */
export const PENDING_MATCH_WORDS: Record<PendingVia, { label: string; role: string; did: string; held: string }> = {
  quick_lead: { label: PENDING_MATCH_LABEL, role: "Added by hand", did: "was added by hand", held: PENDING_MATCH_HELD },
  visitor_form: {
    label: "Booth form: this may be someone you already have",
    role: "From the booth form",
    did: "sent the booth form",
    held: "What they ticked is recorded on the new person only. Nothing was added to the person you already had, and the matching details stay with them.",
  },
  handshake: {
    label: "Booth handshake: this may be someone you already have",
    role: "From the handshake",
    did: "answered your handshake code",
    held: "What they ticked is recorded on the new person only. Nothing was added to the person you already had, and the matching details stay with them.",
  },
  card_capture: {
    label: "Card: this may be someone you already have",
    role: "From a card",
    did: "was read from a card",
    held: "No consent was recorded and no follow-up was drafted for the new person while this waits. Their matching details stay with the person who already had them.",
  },
};
export const WITHDRAWN_MATCH_LINE = "They withdrew their consent. Nothing about them changes whatever you decide.";
/** A withdrawn person and a new person with their own answer from the form: Same person makes them active again (CR-S05). */
export const WITHDRAWN_RETURN_LINE = "They withdrew their consent. If you choose Same person, they become active again, because they agreed again on the form.";
/** "Same person" is not offered for a person under 18: no contact detail may be added to them (CR2-P5). */
export const MINOR_MATCH_LINE = "Marked as under 18, so they cannot be merged with anyone's contact details. Keep them as two people.";

function joinWords(xs: string[]): string {
  if (xs.length <= 1) return xs[0] ?? "";
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

const matchPerson = (p: PendingMatchPerson, role: string, withdrawnLine: string = WITHDRAWN_MATCH_LINE): DuplicatePersonView & { href: string | null; role: string } =>
  p.status === "withdrawn"
    ? { name: WITHDRAWN_MATCH_NAME, lines: [withdrawnLine], href: null, role }
    : {
        name: clip(p.name || "No name"),
        lines: [p.organisation, ...p.emails, ...p.phones].filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, 6).map(clip),
        href: UUID.test(p.id) ? `/people/${p.id.toLowerCase()}` : null,
        role,
      };

export function pendingMatchRow(r: PendingMatchRecord): PendingMatchRowView {
  const via = pendingViaOf(r.via);
  const words = PENDING_MATCH_WORDS[via];
  const kinds = r.kinds.length > 0 ? r.kinds : (["name_organisation"] as PendingMatchKind[]);
  const existingName = r.existing.status === "withdrawn" ? WITHDRAWN_MATCH_NAME.toLowerCase() : clip(r.existing.name || "someone in your people");
  const minor = r.existing.minor === true;
  const selfReturn = r.selfConsent === true && via !== "quick_lead" && via !== "card_capture";
  const existing = matchPerson(r.existing, "Already in your people", selfReturn ? WITHDRAWN_RETURN_LINE : WITHDRAWN_MATCH_LINE);
  return {
    itemId: r.itemId,
    reasonLabel: words.label,
    badge: "possible_duplicate",
    detail: `${clip(r.added.name || "The new person")} ${words.did} with ${joinWords(kinds.map((k) => MATCH_KIND_WORDS[k]))} as ${existingName}. They were not merged.`,
    held: words.held,
    people: [matchPerson(r.added, words.role), minor ? { ...existing, lines: [MINOR_MATCH_LINE] } : existing],
    sameLabel: minor ? null : "Same person: merge into the one you had",
    keepLabel: "Keep as two people",
  };
}

// ---- Accept all high-confidence proposals of one Import ----

export interface AcceptAllRecord {
  importId: string;
  importSource: string | null;
  count: number;
}

export function acceptAllView(r: AcceptAllRecord): AcceptAllView {
  const from = r.importSource ? sourceLabel(r.importSource) : "An import";
  return {
    importId: r.importId,
    sentence: `${from}: ${r.count} high-confidence ${r.count === 1 ? "detail" : "details"} not yet confirmed.`,
    buttonLabel: `Accept all ${r.count}`,
  };
}

export function reviewSentence(n: number): string {
  return n === 0 ? "Nothing is waiting for your review" : `${n} ${n === 1 ? "item is" : "items are"} waiting for your review`;
}

export function reviewPageView(
  load: { ok: true; records: ReviewRecord[]; duplicates?: DuplicateRecord[]; matches?: PendingMatchRecord[]; acceptAll?: AcceptAllRecord[] } | { ok: false },
): ReviewPageView {
  if (!load.ok) return { state: "error", sentence: "The review list could not be loaded", rows: [], duplicates: [], matches: [], acceptAll: [], action: { label: "Try again", href: "/review" }, addPerson: null };
  const rows = load.records.map(reviewRow);
  const duplicates = (load.duplicates ?? []).map(duplicateRow);
  const matches = (load.matches ?? []).map(pendingMatchRow);
  const acceptAll = (load.acceptAll ?? []).filter((a) => a.count > 0).map(acceptAllView);
  const n = rows.length + duplicates.length + matches.length;
  if (n === 0 && acceptAll.length === 0)
    return { state: "empty", sentence: reviewSentence(0), rows, duplicates, matches, acceptAll, action: { label: "See your imports", href: "/imports" }, addPerson: { ...ADD_PERSON } };
  return { state: "ready", sentence: reviewSentence(n), rows, duplicates, matches, acceptAll, action: null, addPerson: null };
}

// ---- Actions: confirm, edit, reject, merge, accept all (AC-R7.2, AC-R7.3) ----

/**
 * What a store call found. "gone": the item or proposal is not there; "decided": someone already decided it; "minor": "Same
 * person" was asked for someone marked as under 18, so nothing was merged (CR2-P5).
 */
export type ReviewOutcome = "done" | "gone" | "decided" | "no_fact" | "minor";

export interface ReviewActionStore {
  /** Marks the Fact confirmed, so identity resolution uses it (AC-R7.4), and closes the item. */
  confirm(itemId: string, memberId: string, ctx: WorkspaceContext): Promise<ReviewOutcome>;
  /** Replaces the Fact's value (the first value is kept), marks it confirmed and closes the item. */
  edit(itemId: string, value: string, memberId: string, ctx: WorkspaceContext): Promise<ReviewOutcome>;
  /** Marks the Fact rejected, if there is one, and closes the item. */
  reject(itemId: string, memberId: string, ctx: WorkspaceContext): Promise<ReviewOutcome>;
  /** Merges the two people of an identity proposal (undoable from the Merge snapshot). */
  merge(proposalId: string, memberId: string, ctx: WorkspaceContext): Promise<ReviewOutcome>;
  /** Records that the two people of a proposal are different, so the proposal stays hidden. */
  rejectDuplicate(proposalId: string, memberId: string, ctx: WorkspaceContext): Promise<ReviewOutcome>;
  /** Confirms every high-confidence, still proposed Fact of one Import. Returns how many. */
  acceptAll(importId: string, memberId: string, ctx: WorkspaceContext): Promise<number>;
  /**
   * A new person's possible match is the same person: the new one is merged into the existing one (undoable). A withdrawn
   * existing person becomes active only when the new one holds their own answer from the form (CR-S05).
   */
  sameMatch(itemId: string, memberId: string, ctx: WorkspaceContext): Promise<ReviewOutcome>;
  /** A new person's possible match is someone else: both stay as they are. */
  keepMatch(itemId: string, memberId: string, ctx: WorkspaceContext): Promise<ReviewOutcome>;
}

export interface ReviewActionDeps {
  store: ReviewActionStore;
  ctx: WorkspaceContext;
  memberId: string;
  /** Told about a store failure; the user sees the fixed "could not be done" text. */
  onError?: (e: unknown) => void;
}

export interface ReviewFormInput {
  action?: unknown;
  itemId?: unknown;
  proposalId?: unknown;
  importId?: unknown;
  value?: unknown;
}

export const REVIEW_ERRORS = {
  badForm: "Choose an item and an action.",
  emptyValue: "Type the corrected detail before you save it.",
  tooLong: "Keep the detail under 500 characters.",
  gone: "This item is no longer in the list. Nothing was changed.",
  decided: "Someone already decided this item. Nothing was changed.",
  noFact: "This item has no detail to confirm or edit. You can dismiss it.",
  noneToAccept: "That import has no high-confidence details left to accept.",
  minor: "That person is marked as under 18, so no contact details can be added to them. Nothing was changed. Keep them as two people.",
  unavailable: "This could not be done right now. Nothing was changed. Try again later.",
} as const;
export type ReviewErrorCode = keyof typeof REVIEW_ERRORS;

export const REVIEW_DONE = {
  confirmed: "Confirmed. It is now treated as true.",
  edited: "Saved and confirmed.",
  rejected: "Done. The item is out of the list and will not be used.",
  merged: "Merged into one person. The merge keeps both records, so it can be undone.",
  kept: "Kept as two people.",
  accepted: "The high-confidence details of that import are confirmed.",
  match_merged: "Merged into the person you already had. Their deal moved with them, and the merge can be undone below. This decision recorded no consent.",
  match_kept: "Kept as two people. The matching details stay with the person who already had them.",
} as const;
export type ReviewDoneCode = keyof typeof REVIEW_DONE;

const pick = <T extends Record<string, string>>(table: T, code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(table, code) ? table[code as keyof T] : null;
/** The page shows only text from the fixed tables above, never text taken from the URL. */
export const reviewErrorMessage = (code: string | undefined): string | null => pick(REVIEW_ERRORS, code);
export const reviewDoneMessage = (code: string | undefined): string | null => pick(REVIEW_DONE, code);

export const MAX_VALUE_CHARS = 500;
const ACTIONS = ["confirm", "edit", "reject", "merge", "accept_all", "match_same", "match_keep"] as const;
const PROPOSAL_ID = /^prop_[\s\S]{1,1000}$/;
const IMPORT_ID = /^[A-Za-z0-9_:.-]{1,200}$/;

const fail = (code: ReviewErrorCode): { location: string; error: string } => ({ location: `/review?error=${code}`, error: REVIEW_ERRORS[code] });
const ok = (code: ReviewDoneCode): { location: string } => ({ location: `/review?done=${code}` });
const outcome = (o: ReviewOutcome, done: ReviewDoneCode): { location: string; error?: string } =>
  o === "done" ? ok(done) : fail(o === "no_fact" ? "noFact" : o);

/** The caller has already checked the session and the same-origin rule. */
export async function reviewAction(deps: ReviewActionDeps, form: ReviewFormInput): Promise<{ location: string; error?: string }> {
  const action = typeof form.action === "string" ? form.action : "";
  if (!(ACTIONS as readonly string[]).includes(action)) return fail("badForm");
  const itemId = typeof form.itemId === "string" && UUID.test(form.itemId) ? form.itemId.toLowerCase() : null;
  const proposalId = typeof form.proposalId === "string" && PROPOSAL_ID.test(form.proposalId) ? form.proposalId : null;
  const { store, ctx, memberId } = deps;
  try {
    if (action === "accept_all") {
      const importId = typeof form.importId === "string" && IMPORT_ID.test(form.importId) ? form.importId : null;
      if (!importId) return fail("badForm");
      return (await store.acceptAll(importId, memberId, ctx)) > 0 ? ok("accepted") : fail("noneToAccept");
    }
    if (action === "merge") return proposalId ? outcome(await store.merge(proposalId, memberId, ctx), "merged") : fail("badForm");
    if (action === "reject" && proposalId && !itemId) return outcome(await store.rejectDuplicate(proposalId, memberId, ctx), "kept");
    if (!itemId) return fail("badForm");
    if (action === "match_same") return outcome(await store.sameMatch(itemId, memberId, ctx), "match_merged");
    if (action === "match_keep") return outcome(await store.keepMatch(itemId, memberId, ctx), "match_kept");
    if (action === "confirm") return outcome(await store.confirm(itemId, memberId, ctx), "confirmed");
    if (action === "reject") return outcome(await store.reject(itemId, memberId, ctx), "rejected");
    const value = typeof form.value === "string" ? form.value.replace(/\s+/g, " ").trim() : "";
    if (!value) return fail("emptyValue");
    if (value.length > MAX_VALUE_CHARS) return fail("tooLong");
    return outcome(await store.edit(itemId, value, memberId, ctx), "edited");
  } catch (e) {
    deps.onError?.(e);
    return fail("unavailable");
  }
}
