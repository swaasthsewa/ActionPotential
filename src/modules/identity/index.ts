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
  facts?: FactValue[];
}

export interface IdentityPerson {
  id: string;
  name: string | null;
  organisation: string | null;
  emails: string[];
  phones: string[];
  facts: FactValue[];
  sourceItemIds: string[];
}

export type MergeRule = "shared_email" | "shared_phone";
export type ProposalRule = "name_organisation" | "role_email" | "shared_phone_many_names";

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
  const email = normaliseEmail(item.email);
  const phone = normalisePhone(item.phone);
  return {
    id: personIdFor(item.id),
    name: item.name?.trim() || null,
    organisation: item.organisation?.trim() || null,
    emails: email ? [email] : [],
    phones: phone ? [phone] : [],
    facts: mergeFacts(item.facts ?? [], []),
    sourceItemIds: [item.id],
  };
}

function combine(survivor: IdentityPerson, merged: IdentityPerson): IdentityPerson {
  return {
    id: survivor.id,
    name: survivor.name ?? merged.name,
    organisation: survivor.organisation ?? merged.organisation,
    emails: sortedUnique([...survivor.emails, ...merged.emails]),
    phones: sortedUnique([...survivor.phones, ...merged.phones]),
    facts: mergeFacts(survivor.facts, merged.facts),
    sourceItemIds: sortedUnique([...survivor.sourceItemIds, ...merged.sourceItemIds]),
  };
}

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
      const sorted = [...items].sort((x, y) => cmp(x.id, y.id));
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
      candidates.sort((x, y) => cmp(x.rule, y.rule) || cmp(x.value, y.value) || cmp(x.a, y.a) || cmp(x.b, y.b));

      // Merges the user undid stay undone: they are carried over and their pair is not merged again.
      const undone = (await deps.store.load(ctx.workspaceId)).merges.filter((m) => m.status === "undone");
      // Each undone pair is kept as the source items on both sides, so it holds for whole clusters and not only for two roots.
      const undoneSides = undone.map((m) => [new Set(m.snapshot.survivor.sourceItemIds), new Set(m.snapshot.merged.sourceItemIds)] as const);
      const splitsUndone = (x: IdentityPerson, y: IdentityPerson): boolean => {
        const has = (side: ReadonlySet<string>, p: IdentityPerson) => p.sourceItemIds.some((id) => side.has(id));
        return undoneSides.some(([s, m]) => (has(s, x) && has(m, y)) || (has(s, y) && has(m, x)));
      };
      const merges: Merge[] = undone.map((m) => structuredClone(m));
      const usedIds = new Set(merges.map((m) => m.id));
      for (const c of candidates) {
        const ra = root(c.a);
        const rb = root(c.b);
        if (ra === rb) continue;
        const [lo, hi] = ra < rb ? [ra, rb] : [rb, ra];
        const survivor = people.get(lo)!;
        const merged = people.get(hi)!;
        if (splitsUndone(survivor, merged)) continue;
        merges.push({
          id: usedIds.has(`merge_${merged.id}`) ? `merge_${merged.id}_${merges.length + 1}` : `merge_${merged.id}`,
          seq: merges.length + 1,
          survivorId: survivor.id,
          mergedId: merged.id,
          rule: c.rule,
          value: c.value,
          status: "applied",
          at,
          snapshot: { survivor: structuredClone(survivor), merged: structuredClone(merged) },
        });
        people.set(lo, combine(survivor, merged));
        people.delete(hi);
        parent.set(hi, lo);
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

function proposalsFor(people: IdentityPerson[], items: SourceItem[], crowded: (phone: string) => boolean): Proposal[] {
  const out = new Map<string, Proposal>();
  const add = (rule: ProposalRule, value: string, ids: string[]) => {
    const uniq = sortedUnique(ids);
    for (let i = 0; i < uniq.length; i++) {
      for (let j = i + 1; j < uniq.length; j++) {
        const id = `prop_${rule}_${value}_${uniq[i]}_${uniq[j]}`;
        out.set(id, { id, personIds: [uniq[i], uniq[j]], rule, value });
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
  return [...out.values()].sort((x, y) => cmp(x.rule, y.rule) || cmp(x.value, y.value) || cmp(x.personIds.join(), y.personIds.join()));
}
