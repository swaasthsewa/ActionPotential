// Identity_Resolver (AC-R8.1, AC-R8.2, AC-R8.3, AC-R8.4, AC-R8.5, AC-R8.6). Pure functions plus a store port.
// Resolution is deterministic: candidate pairs are sorted by a stable key (kind, normalised value, source item id) and every
// person id derives from its lowest source item id, so import order cannot change the outcome (AC-P4).
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";

export interface FactValue {
  kind: string;
  value: string;
}

export interface SourceItem {
  id: string;
  name?: string | null;
  organisation?: string | null;
  email?: string | null;
  phone?: string | null;
  /** More addresses and numbers, for an anchor (a person who already has several). */
  emails?: string[];
  phones?: string[];
  facts?: FactValue[];
  /**
   * Anchor: a person made outside identity resolution (a booth visitor, a seeded person, a saved card). The person keeps this
   * id (its people row), and it survives any merge, so its receipts, deals and history stay where they are.
   */
  personId?: string;
  /**
   * Items with the same key are one conversation with one counterpart, such as the windows of one one-to-one chat. They are
   * joined automatically (rule same_conversation): the import itself says it is the same person.
   */
  conversation?: string | null;
  /** The person is only named by someone else in this item (a mention), with no conversation of their own. */
  mention?: boolean;
}

export interface IdentityPerson {
  id: string;
  name: string | null;
  organisation: string | null;
  emails: string[];
  phones: string[];
  facts: FactValue[];
  sourceItemIds: string[];
  /**
   * Set (true) when every item of the person is a mention. Such a person is not listed on the People pages: it joins a listed
   * person on a shared email or phone, or through a reviewer's merge when only the name matches (proposal same_name).
   */
  mentionOnly?: true;
}

/**
 * "reviewed": a reviewer merged a Proposal on the Review_Queue page; `value` is then the proposal id.
 * "same_conversation": the items are windows of one conversation with one counterpart (`value` is the conversation key).
 */
export type MergeRule = "shared_email" | "shared_phone" | "same_conversation" | "reviewed";
/** "same_name": the same name and nothing else in common (no shared email or phone); never merged without a reviewer. */
export type ProposalRule = "name_organisation" | "role_email" | "shared_phone_many_names" | "same_name";

export interface Merge {
  id: string;
  seq: number;
  survivorId: string;
  mergedId: string;
  rule: MergeRule;
  value: string;
  status: "applied" | "undone";
  at: string;
  /** Both people exactly as they were before the merge. */
  snapshot: { survivor: IdentityPerson; merged: IdentityPerson };
}

export interface Proposal {
  id: string;
  personIds: [string, string];
  rule: ProposalRule;
  value: string;
}

export interface IdentityState {
  people: IdentityPerson[];
  merges: Merge[];
  proposals: Proposal[];
}

export interface IdentityStore {
  load(workspaceId: string): Promise<IdentityState>;
  save(workspaceId: string, state: IdentityState): Promise<void>;
}

export function createInMemoryIdentityStore(): IdentityStore {
  const rows = new Map<string, IdentityState>();
  return {
    async load(ws) {
      return structuredClone(rows.get(ws) ?? { people: [], merges: [], proposals: [] });
    },
    async save(ws, state) {
      rows.set(ws, structuredClone(state));
    },
  };
}

export const ROLE_LOCAL_PARTS: readonly string[] = ["info", "sales", "admin", "office", "contact", "hello", "support"];
export const SHARED_PHONE_NAME_LIMIT = 3;

/** E.164 with a leading plus, or null. A bare national number is read as Indian (+91). */
export function normalisePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!/^[+\d\s().-]+$/.test(s) || s.indexOf("+", 1) !== -1) return null;
  const plus = s.startsWith("+");
  let d = s.replace(/\D/g, "");
  if (!plus && d.startsWith("00")) return finish(d.slice(2));
  if (plus) return finish(d);
  if (d.length === 10 && /^[6-9]/.test(d)) d = `91${d}`;
  else if (d.length === 11 && d.startsWith("0") && /^[6-9]/.test(d.slice(1))) d = `91${d.slice(1)}`;
  else if (!(d.length === 12 && d.startsWith("91"))) return null;
  return finish(d);
}

function finish(digits: string): string | null {
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
}

export function normaliseEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const e = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

export function isRoleEmail(email: string): boolean {
  return ROLE_LOCAL_PARTS.includes(email.slice(0, email.indexOf("@")));
}

const normText = (s: string | null | undefined): string => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const personIdFor = (itemId: string): string => `p_${itemId}`;

function sortedUnique(xs: string[]): string[] {
  return [...new Set(xs)].sort(cmp);
}

function mergeFacts(a: FactValue[], b: FactValue[]): FactValue[] {
  const byKey = new Map<string, FactValue>();
  for (const f of [...a, ...b]) byKey.set(JSON.stringify([f.kind, f.value]), f);
  return [...byKey.entries()].sort((x, y) => cmp(x[0], y[0])).map(([, f]) => f);
}

function personFromItem(item: SourceItem): IdentityPerson {
  const emails = [item.email, ...(item.emails ?? [])].map(normaliseEmail).filter((e): e is string => e !== null);
  const phones = [item.phone, ...(item.phones ?? [])].map(normalisePhone).filter((p): p is string => p !== null);
  const p: IdentityPerson = {
    id: item.personId ?? personIdFor(item.id),
    name: item.name?.trim() || null,
    organisation: item.organisation?.trim() || null,
    emails: sortedUnique(emails),
    phones: sortedUnique(phones),
    facts: mergeFacts(item.facts ?? [], []),
    sourceItemIds: [item.id],
  };
  if (item.mention === true && !item.personId) p.mentionOnly = true;
  return p;
}

function combine(survivor: IdentityPerson, merged: IdentityPerson): IdentityPerson {
  const p: IdentityPerson = {
    id: survivor.id,
    name: survivor.name ?? merged.name,
    organisation: survivor.organisation ?? merged.organisation,
    emails: sortedUnique([...survivor.emails, ...merged.emails]),
    phones: sortedUnique([...survivor.phones, ...merged.phones]),
    facts: mergeFacts(survivor.facts, merged.facts),
    sourceItemIds: sortedUnique([...survivor.sourceItemIds, ...merged.sourceItemIds]),
  };
  if (survivor.mentionOnly && merged.mentionOnly) p.mentionOnly = true;
  return p;
}

/** The `value` prefix of a Merge a reviewer made from a quick lead's possible match (CR2-R20.2): `manual:<review item id>`. */
export const MANUAL_MATCH_PREFIX = "manual:";

/** True for a Merge a reviewer made from a quick lead's possible match: carried over by resolve as it is (two anchors). */
export const isManualMatchMerge = (m: Pick<Merge, "rule" | "value">): boolean => m.rule === "reviewed" && m.value.startsWith(MANUAL_MATCH_PREFIX);

/** True for an anchor: a person whose id is its own people row, not one derived from a Source_Item (p_<item>). */
export const isAnchor = (p: Pick<IdentityPerson, "id">): boolean => !p.id.startsWith("p_");

/**
 * Which of two people survives a merge: an anchor first (it holds receipts, deals and history), then a person with a
 * conversation of their own over a mention, then the lower id. A total order, so the outcome does not depend on import order.
 */
function survivorRank(p: IdentityPerson): number {
  return isAnchor(p) ? 0 : p.mentionOnly ? 2 : 1;
}
const better = (a: IdentityPerson, aKey: string, b: IdentityPerson, bKey: string): boolean =>
  survivorRank(a) !== survivorRank(b) ? survivorRank(a) < survivorRank(b) : aKey < bKey;

interface Candidate {
  rule: MergeRule;
  value: string;
  a: string;
  b: string;
}

export interface IdentityResolver {
  /** Deterministic and order-independent before any review decision (AC-P4). Replaces the stored resolution. */
  resolve(items: SourceItem[], ctx: WorkspaceContext): Promise<IdentityState>;
  /** Exact restore of both people from the Merge snapshot (AC-R8.3). */
  undoMerge(mergeId: string, ctx: WorkspaceContext): Promise<void>;
}

export function createIdentityResolver(deps: { store: IdentityStore }): IdentityResolver {
  return {
    async resolve(items, ctx) {
      const at = now(ctx).toISOString();
      // Merges a reviewer made from a quick lead's possible match (CR2-R20.2) join two anchors, which resolution itself never
      // does, so they are carried over as they are and the person merged away takes no part.
      const stored = (await deps.store.load(ctx.workspaceId)).merges;
      const handMade = stored.filter((m) => m.status === "applied" && isManualMatchMerge(m));
      const mergedAway = new Set(handMade.map((m) => m.mergedId));
      const sorted = [...items].filter((it) => !(it.personId && mergedAway.has(it.personId))).sort((x, y) => cmp(x.id, y.id));
      const people = new Map<string, IdentityPerson>(sorted.map((it) => [it.id, personFromItem(it)]));
      const parent = new Map<string, string>(sorted.map((it) => [it.id, it.id]));
      const root = (id: string): string => {
        let r = id;
        while (parent.get(r) !== r) r = parent.get(r)!;
        return r;
      };

      // Group items by normalised value, and count the distinct names behind each phone.
      const byEmail = new Map<string, string[]>();
      const byPhone = new Map<string, string[]>();
      const phoneNames = new Map<string, Set<string>>();
      for (const it of sorted) {
        const p = people.get(it.id)!;
        for (const e of p.emails) byEmail.set(e, [...(byEmail.get(e) ?? []), it.id]);
        for (const ph of p.phones) {
          byPhone.set(ph, [...(byPhone.get(ph) ?? []), it.id]);
          const n = normText(it.name);
          if (n) phoneNames.set(ph, (phoneNames.get(ph) ?? new Set()).add(n));
        }
      }
      const crowded = (ph: string): boolean => (phoneNames.get(ph)?.size ?? 0) >= SHARED_PHONE_NAME_LIMIT;

      const candidates: Candidate[] = [];
      for (const [value, ids] of byEmail) {
        if (isRoleEmail(value)) continue;
        for (let i = 1; i < ids.length; i++) candidates.push({ rule: "shared_email", value, a: ids[0], b: ids[i] });
      }
      for (const [value, ids] of byPhone) {
        if (crowded(value)) continue;
        for (let i = 1; i < ids.length; i++) candidates.push({ rule: "shared_phone", value, a: ids[0], b: ids[i] });
      }
      const byConversation = new Map<string, string[]>();
      for (const it of sorted) if (it.conversation) byConversation.set(it.conversation, [...(byConversation.get(it.conversation) ?? []), it.id]);
      for (const [value, ids] of byConversation) {
        for (let i = 1; i < ids.length; i++) candidates.push({ rule: "same_conversation", value, a: ids[0], b: ids[i] });
      }
      candidates.sort((x, y) => cmp(x.rule, y.rule) || cmp(x.value, y.value) || cmp(x.a, y.a) || cmp(x.b, y.b));

      // Merges the user undid stay undone: they are carried over and their pair is not merged again.
      const undone = stored.filter((m) => m.status === "undone");
      const reviewedMerges = stored.filter((m) => m.status === "applied" && m.rule === "reviewed" && !isManualMatchMerge(m)).sort((x, y) => x.seq - y.seq);
      // Each undone pair is kept as the source items on both sides, so it holds for whole clusters and not only for two roots.
      const undoneSides = undone.map((m) => [new Set(m.snapshot.survivor.sourceItemIds), new Set(m.snapshot.merged.sourceItemIds)] as const);
      const splitsUndone = (x: IdentityPerson, y: IdentityPerson): boolean => {
        const has = (side: ReadonlySet<string>, p: IdentityPerson) => p.sourceItemIds.some((id) => side.has(id));
        return undoneSides.some(([s, m]) => (has(s, x) && has(m, y)) || (has(s, y) && has(m, x)));
      };
      const merges: Merge[] = [...undone, ...handMade].sort((x, y) => x.seq - y.seq).map((m) => structuredClone(m));
      const usedIds = new Set(merges.map((m) => m.id));
      const join = (a: string, b: string, rule: MergeRule, value: string): void => {
        const ra = root(a);
        const rb = root(b);
        if (ra === rb) return;
        const [lo, hi] = better(people.get(ra)!, ra, people.get(rb)!, rb) ? [ra, rb] : [rb, ra];
        const survivor = people.get(lo)!;
        const merged = people.get(hi)!;
        if (splitsUndone(survivor, merged)) return;
        // Two anchors are two people rows that the App already keeps apart (each was made on its own path, which looks for
        // a shared email or phone first); joining them would leave one row's receipts behind.
        if (isAnchor(survivor) && isAnchor(merged)) return;
        const base = rule === "reviewed" ? `merge_reviewed_${merged.id}` : `merge_${merged.id}`;
        const id = usedIds.has(base) ? `${base}_${merges.length + 1}` : base;
        usedIds.add(id);
        merges.push({
          id,
          seq: merges.length + 1,
          survivorId: survivor.id,
          mergedId: merged.id,
          rule,
          value,
          status: "applied",
          at,
          snapshot: { survivor: structuredClone(survivor), merged: structuredClone(merged) },
        });
        people.set(lo, combine(survivor, merged));
        people.delete(hi);
        parent.set(hi, lo);
      };
      for (const c of candidates) join(c.a, c.b, c.rule, c.value);
      // Merges a reviewer made from a proposal (task 17.4) are applied again after the automatic ones, by the source items on
      // each side, so a new import does not split what the reviewer joined. One whose sides are gone or already joined is dropped.
      for (const m of reviewedMerges) {
        const a = m.snapshot.survivor.sourceItemIds.find((id) => parent.has(id));
        const b = m.snapshot.merged.sourceItemIds.find((id) => parent.has(id));
        if (a && b) join(a, b, "reviewed", m.value);
      }

      const finalPeople = [...people.values()].sort((x, y) => cmp(x.id, y.id));
      const proposals = proposalsFor(finalPeople, sorted, crowded);
      const state: IdentityState = { people: finalPeople, merges, proposals };
      await deps.store.save(ctx.workspaceId, state);
      return structuredClone(state);
    },

    async undoMerge(mergeId, ctx) {
      const state = await deps.store.load(ctx.workspaceId);
      const merge = state.merges.find((m) => m.id === mergeId);
      if (!merge) throw new Error(`Merge ${mergeId} not found`);
      if (merge.status === "undone") throw new Error(`Merge ${mergeId} is already undone`);
      const later = state.merges.find(
        (m) => m.status === "applied" && m.seq > merge.seq && [m.survivorId, m.mergedId].some((id) => id === merge.survivorId || id === merge.mergedId),
      );
      if (later) throw new Error(`Undo ${later.id} first: it changed one of these people after this merge`);
      const people = state.people.filter((p) => p.id !== merge.survivorId && p.id !== merge.mergedId);
      people.push(structuredClone(merge.snapshot.survivor), structuredClone(merge.snapshot.merged));
      people.sort((x, y) => cmp(x.id, y.id));
      merge.status = "undone";
      await deps.store.save(ctx.workspaceId, { ...state, people });
    },
  };
}

/**
 * A reviewer's merge of one Proposal (task 17.4, AC-R7.2). Pure. The lower person id survives, as in automatic merges, and the
 * Merge keeps both people's snapshots, so undoMerge restores them exactly. Proposals that name the merged person are dropped;
 * the next resolve works them out again. Null when the proposal is gone or one of its people no longer exists.
 */
export function applyReviewedMerge(state: IdentityState, proposalId: string, at: string): { state: IdentityState; merge: Merge } | null {
  const pr = state.proposals.find((p) => p.id === proposalId);
  if (!pr || pr.personIds[0] === pr.personIds[1]) return null;
  const a = state.people.find((p) => p.id === pr.personIds[0]);
  const b = state.people.find((p) => p.id === pr.personIds[1]);
  if (!a || !b || (isAnchor(a) && isAnchor(b))) return null;
  const [survivor, merged] = better(a, a.id, b, b.id) ? [a, b] : [b, a];
  const seq = state.merges.reduce((n, m) => Math.max(n, m.seq), 0) + 1;
  const base = `merge_reviewed_${merged.id}`;
  const merge: Merge = {
    id: state.merges.some((m) => m.id === base) ? `${base}_${seq}` : base,
    seq,
    survivorId: survivor.id,
    mergedId: merged.id,
    rule: "reviewed",
    value: pr.id,
    status: "applied",
    at,
    snapshot: { survivor: structuredClone(survivor), merged: structuredClone(merged) },
  };
  const people = state.people.filter((p) => p.id !== merged.id).map((p) => (p.id === survivor.id ? combine(survivor, merged) : structuredClone(p)));
  const proposals = state.proposals.filter((p) => !p.personIds.includes(merged.id)).map((p) => structuredClone(p));
  return { state: { people, merges: [...state.merges.map((m) => structuredClone(m)), merge], proposals }, merge };
}

function proposalsFor(people: IdentityPerson[], items: SourceItem[], crowded: (phone: string) => boolean): Proposal[] {
  const out = new Map<string, Proposal>();
  const byId = new Map(people.map((p) => [p.id, p]));
  const proposedPairs = new Set<string>();
  const add = (rule: ProposalRule, value: string, ids: string[]) => {
    const uniq = sortedUnique(ids);
    for (let i = 0; i < uniq.length; i++) {
      for (let j = i + 1; j < uniq.length; j++) {
        const [x, y] = [byId.get(uniq[i])!, byId.get(uniq[j])!];
        // Two anchors are never merged (see join), so proposing it would offer a button that cannot work.
        if (isAnchor(x) && isAnchor(y)) continue;
        // A name match is only worth a reviewer's time when one side is a listed person; two mentions wait for one.
        if (rule === "same_name" && (x.mentionOnly && y.mentionOnly)) continue;
        // The same pair under a stronger rule is enough: one question per pair. Two different organisations already say
        // they are two people, so the name alone is not asked about then.
        if (rule === "same_name" && proposedPairs.has(`${uniq[i]}|${uniq[j]}`)) continue;
        if (rule === "same_name" && x.organisation && y.organisation && normText(x.organisation) !== normText(y.organisation)) continue;
        const id = `prop_${rule}_${value}_${uniq[i]}_${uniq[j]}`;
        out.set(id, { id, personIds: [uniq[i], uniq[j]], rule, value });
        proposedPairs.add(`${uniq[i]}|${uniq[j]}`);
      }
    }
  };
  const grouped = (keysOf: (p: IdentityPerson) => string[]): Map<string, string[]> => {
    const m = new Map<string, string[]>();
    for (const p of people) for (const k of keysOf(p)) m.set(k, [...(m.get(k) ?? []), p.id]);
    return m;
  };
  for (const [v, ids] of grouped((p) => p.emails.filter(isRoleEmail))) add("role_email", v, ids);
  for (const [v, ids] of grouped((p) => p.phones.filter(crowded))) add("shared_phone_many_names", v, ids);
  const orgKeyByItem = new Map(items.map((it) => [it.id, normText(it.name) && normText(it.organisation) ? `${normText(it.name)}|${normText(it.organisation)}` : null]));
  for (const [v, ids] of grouped((p) => sortedUnique(p.sourceItemIds.map((s) => orgKeyByItem.get(s)).filter((k): k is string => !!k)))) {
    add("name_organisation", v, ids);
  }
  // AC-R8.2 widened: the same name with nothing else in common is a question for a reviewer, never an automatic merge.
  // Added last, so a pair already proposed under a stronger rule is not asked twice.
  for (const [v, ids] of grouped((p) => (normText(p.name) ? [normText(p.name)] : []))) add("same_name", v, ids);
  return [...out.values()].sort((x, y) => cmp(x.rule, y.rule) || cmp(x.value, y.value) || cmp(x.personIds.join(), y.personIds.join()));
}
