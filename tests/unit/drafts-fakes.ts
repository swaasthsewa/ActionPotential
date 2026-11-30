// In-memory ports for the draft and withdrawal tests, built on the consent fakes.
import { createDraftService, createWithdrawalService, type Draft, type DraftStore, type PersonContact, type PersonDirectory } from "../../src/modules/drafts/index.ts";
import type { ConsentGate } from "../../src/modules/consent/gate/index.ts";
import type { TxRunner } from "../../src/platform/tenancy/index.ts";
import { build, CTX, PERSON } from "./consent-fakes.ts";

export function memoryDrafts() {
  const rows = new Map<string, Draft>();
  const store: DraftStore = {
    insert: async (d) => void rows.set(d.id, structuredClone(d)),
    get: async (ws, id) => {
      const d = rows.get(id);
      return d && d.workspaceId === ws ? structuredClone(d) : null;
    },
    save: async (d) => {
      if (!rows.has(d.id)) throw new Error("no such draft");
      rows.set(d.id, structuredClone(d));
    },
    saveIf: async (d, expected) => {
      const cur = rows.get(d.id);
      if (!cur || cur.status !== expected) return false;
      rows.set(d.id, structuredClone(d));
      return true;
    },
    forPerson: async (ws, p) => [...rows.values()].filter((d) => d.workspaceId === ws && d.personId === p).map((d) => structuredClone(d)),
  };
  return { store, rows };
}

export function memoryPeople(initial: PersonContact[]) {
  const rows = new Map(initial.map((p) => [p.id, { ...p }]));
  const people: PersonDirectory = {
    get: async (_ws, id) => (rows.has(id) ? { ...rows.get(id)! } : null),
    setStatus: async (_ws, id, status) => void (rows.get(id)!.status = status),
  };
  return { people, rows };
}

export const PHONE = "+919876543210";
export const EMAIL_ADDR = "asha@example.com";
export const RECEIPT = "https://app.example/c/r/tok123";

export function buildDrafts(opts: { seed?: number; at?: string; people?: PersonContact[]; spyGate?: boolean } = {}) {
  const c = build({ seed: opts.seed, at: opts.at });
  const d = memoryDrafts();
  const p = memoryPeople(opts.people ?? [{ id: PERSON, status: "active", phoneE164: PHONE, email: EMAIL_ADDR }]);
  const gateCalls: { personId: string; purpose: string; channel: string; allowed: boolean }[] = [];
  const gate: ConsentGate = {
    allow: async (a, ctx) => {
      const r = await c.gate.allow(a, ctx);
      gateCalls.push({ personId: a.personId, purpose: a.purpose, channel: a.channel, allowed: r.allowed });
      return r;
    },
  };
  let n = 0;
  const sent: string[] = [];
  const drafts = createDraftService({
    gate,
    store: d.store,
    people: p.people,
    consent: c.store,
    senderIdentity: async () => "Asha Traders",
    receiptLink: async (_ctx, person) => `${RECEIPT}-${person.slice(0, 4)}`,
    system: c.system,
    newId: () => `d${(++n).toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`,
  });
  // Snapshot every store so a throw inside run() undoes all of them, as one Postgres transaction would.
  const tx: TxRunner = {
    async run(ws, fn) {
      const snap = { e: structuredClone(c.events), r: structuredClone(c.receipts), d: structuredClone(d.rows), p: structuredClone(p.rows) };
      try {
        return await fn();
      } catch (e) {
        c.events.clear(); for (const [k, v] of snap.e) c.events.set(k, v);
        c.receipts.clear(); for (const [k, v] of snap.r) c.receipts.set(k, v);
        d.rows.clear(); for (const [k, v] of snap.d) d.rows.set(k, v);
        p.rows.clear(); for (const [k, v] of snap.p) p.rows.set(k, v);
        throw e;
      }
    },
  };
  const makeWithdrawal = (store: DraftStore = d.store) =>
    createWithdrawalService({ recorder: c.recorder, consent: c.store, store, people: p.people, tx, system: c.system });
  return { ...c, drafts, draftRows: d.rows, draftStore: d.store, peopleRows: p.rows, people: p.people, gateCalls, tx, withdrawal: makeWithdrawal(), makeWithdrawal, sent, CTX };
}
