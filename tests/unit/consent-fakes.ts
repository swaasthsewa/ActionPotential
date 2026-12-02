// Shared in-memory fakes for the consent tests: a store whose withLock serialises per workspace, a seeded PRNG.
import { createKeyService } from "../../src/platform/keys/index.ts";
import { createLedger, type ConsentStore, type LedgerTx } from "../../src/modules/consent/ledger/index.ts";
import { createReceiptSigner } from "../../src/modules/consent/receipt/index.ts";
import { createBasisRecorder } from "../../src/modules/consent/gate/basis.ts";
import { createConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createLedgerExporter, createLedgerVerifier } from "../../src/modules/consent/verifier/index.ts";
import type { ConsentEvent, SignedReceipt } from "../../src/modules/consent/types.ts";

export const WS = "11111111-1111-4111-8111-111111111111";
export const WS2 = "22222222-2222-4222-8222-222222222222";
export const CTX = { workspaceId: WS, clockOffsetDays: 0 };
export const PERSON = "33333333-3333-4333-8333-333333333333";
export const STAFF = "44444444-4444-4444-8444-444444444444";

export function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function memoryStore(opts: { yieldInHead?: boolean; minors?: Iterable<string> } = {}) {
  /** People marked as under 18 (people.minor_flag), for the Consent_Gate's minor rule. Tests may add to it. */
  const minors = new Set<string>(opts.minors ?? []);
  const events = new Map<string, ConsentEvent[]>();
  const receipts = new Map<string, SignedReceipt[]>();
  const tails = new Map<string, Promise<unknown>>();
  const list = <T>(m: Map<string, T[]>, ws: string): T[] => {
    if (!m.has(ws)) m.set(ws, []);
    return m.get(ws)!;
  };
  const store: ConsentStore = {
    withLock(ws, fn) {
      const run = (tails.get(ws) ?? Promise.resolve()).then(async () => {
        // Transactional like Postgres: a throwing fn leaves nothing behind.
        const savedE = [...list(events, ws)];
        const savedR = [...list(receipts, ws)];
        const tx: LedgerTx = {
          head: async () => {
            const e = list(events, ws);
            const h = e[e.length - 1] ?? null;
            if (opts.yieldInHead) await new Promise((r) => setImmediate(r));
            return h;
          },
          insertReceipt: async (r) => void list(receipts, ws).push(r),
          insert: async (e) => void list(events, ws).push(e),
        };
        try {
          return await fn(tx);
        } catch (e) {
          events.set(ws, savedE);
          receipts.set(ws, savedR);
          throw e;
        }
      });
      tails.set(ws, run.catch(() => {}));
      return run;
    },
    allEvents: async (ws) => structuredClone(list(events, ws)),
    allReceipts: async (ws) => structuredClone(list(receipts, ws)),
    receiptsForPerson: async (ws, p) => structuredClone(list(receipts, ws).filter((r) => r.personId === p)),
    eventsForReceipts: async (ws, ids) => structuredClone(list(events, ws).filter((e) => ids.includes(e.receiptId))),
    isMinor: async (_ws, p) => minors.has(p),
  };
  return { store, events, receipts, minors };
}

export function build(opts: { seed?: number; yieldInHead?: boolean; at?: string } = {}) {
  const rnd = mulberry32(opts.seed ?? 1);
  const mem = memoryStore(opts);
  const keys = createKeyService("test-master-key-not-a-secret");
  let n = 0;
  const id = (p: string) => () => `${p}${(++n).toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
  const system = () => new Date(opts.at ?? "2026-12-01T09:00:00.000Z");
  const signer = createReceiptSigner({
    keys,
    signingKeyId: "k1",
    random: (len) => Buffer.from(Array.from({ length: len }, () => Math.floor(rnd() * 256))),
    newId: id("a"),
  });
  const ledger = createLedger({ store: mem.store, system, newId: id("b") });
  const recorder = createBasisRecorder({ signer, ledger, store: mem.store, system });
  const gate = createConsentGate({ store: mem.store });
  const exporter = createLedgerExporter({ store: mem.store, keys });
  const verifier = createLedgerVerifier({ store: mem.store, keys });
  return { ...mem, keys, signer, ledger, recorder, gate, exporter, verifier, system, rnd };
}
