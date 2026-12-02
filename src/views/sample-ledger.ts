// The sample ledger behind `/trust` (CR-01 task 31.2; CR1-R39.5, CR1-R40.2, CR1-P5, design "Sample_Data"). Built at request time,
// once per process, by the real receipt signer, basis recorder, ledger, checkpoint writer and exporter, on a tiny in-memory store
// and the published sample key (src/modules/consent/sample-key.ts). No database is opened, so `/trust` works with Postgres stopped.
// Everything is synthetic: reserved example.com addresses and the +91 99999 0xxxx phone range. The clock, ids and salts are fixed,
// so the sample is the same on every start and its hashes can be compared across visits.
import { createHash } from "node:crypto";
import { createLedger, type ConsentStore, type LedgerTx } from "../modules/consent/ledger/index.ts";
import { createReceiptSigner } from "../modules/consent/receipt/index.ts";
import { createBasisRecorder } from "../modules/consent/gate/basis.ts";
import { createCheckpointWriter, type CheckpointStore, type CheckpointTx } from "../modules/consent/checkpoint/index.ts";
import { createLedgerExporter, plainResult, verifyLedger, withReceiptFields, type LedgerExport, type PlainVerifyResult } from "../modules/consent/verifier/index.ts";
import { SAMPLE_KEY_ID, SAMPLE_WORKSPACE_ID, sampleKeys, samplePublicKeys } from "../modules/consent/sample-key.ts";
import type { ConsentEvent, LedgerCheckpoint, SignedReceipt } from "../modules/consent/types.ts";
import { PURPOSE_LABELS } from "./approvals.ts";
import { buildReceiptPage, type ReceiptPageView } from "./public-consent.ts";

export const SAMPLE_BUSINESS = { name: "Kaveri Industrial Supplies", grievanceContact: "grievance@kaveri-supplies.example.com" } as const;
export const SAMPLE_EVENT = { id: "5a5a0001-5a5a-4a5a-8a5a-5a5a5a5a0001", place: "Sample Industrial Expo, Pune" } as const;
/** The person the sample passport belongs to. */
export const SAMPLE_HOLDER = { id: "5a5a0002-5a5a-4a5a-8a5a-5a5a5a5a0002", name: "Asha Verma", email: "asha.verma@example.com", phone: "+919999901001" } as const;
const SAMPLE_OTHER = { id: "5a5a0003-5a5a-4a5a-8a5a-5a5a5a5a0003", name: "Rohit Iyer", email: "rohit.iyer@example.com" } as const;
const SAMPLE_STAFF = "5a5a0004-5a5a-4a5a-8a5a-5a5a5a5a0004";
/** Each clock read moves the sample on by seven minutes from this instant, so every event has its own time. */
const SAMPLE_START = Date.parse("2026-11-20T04:30:00.000Z");

export interface SampleLedger {
  /** The plain Ledger_Export, as `/consent` would download it. */
  export: LedgerExport;
  /** The Tamper_Lab's copy: the export with each receipt's signed public fields. */
  copy: LedgerExport;
  /** The server's answer for the clean copy, pinned to the sample key. */
  initial: PlainVerifyResult;
  receipts: SignedReceipt[];
  events: ConsentEvent[];
  checkpoint: LedgerCheckpoint;
  /** The sample passport of SAMPLE_HOLDER. */
  passport: ReceiptPageView;
  labels: Readonly<Record<string, string>>;
}

/** A ConsentStore and CheckpointStore over arrays. One build at a time runs in it, so the lock only has to keep the order. */
function memoryStores(signingKeyId: string) {
  const events: ConsentEvent[] = [];
  const receipts: SignedReceipt[] = [];
  const checkpoints: LedgerCheckpoint[] = [];
  let tail: Promise<unknown> = Promise.resolve();
  const locked = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn);
    tail = run.catch(() => undefined);
    return run;
  };
  const consent: ConsentStore = {
    withLock: (_ws, fn) =>
      locked(async () => {
        const e0 = events.length;
        const r0 = receipts.length;
        const tx: LedgerTx = {
          head: async () => events[events.length - 1] ?? null,
          insertReceipt: async (r) => void receipts.push(r),
          insert: async (e) => void events.push(e),
        };
        try {
          return await fn(tx);
        } catch (err) {
          events.length = e0;
          receipts.length = r0;
          throw err;
        }
      }),
    allEvents: async () => structuredClone(events),
    allReceipts: async () => structuredClone(receipts),
    receiptsForPerson: async (_ws, personId) => structuredClone(receipts.filter((r) => r.personId === personId)),
    eventsForReceipts: async (_ws, ids) => structuredClone(events.filter((e) => ids.includes(e.receiptId))),
    // The sample's two people (SAMPLE_HOLDER and SAMPLE_OTHER) are adults; it has no minor.
    isMinor: async () => false,
  };
  const checkpointStore: CheckpointStore = {
    withLock: (_ws, fn) =>
      locked(async () => {
        const tx: CheckpointTx = {
          head: async () => {
            const h = events[events.length - 1];
            return h ? { seq: h.seq, hash: h.hash } : null;
          },
          latest: async () => checkpoints[checkpoints.length - 1] ?? null,
          signingKeyId: async () => signingKeyId,
          insert: async (c) => void checkpoints.push(c),
        };
        return fn(tx);
      }),
    latest: async () => checkpoints[checkpoints.length - 1] ?? null,
    all: async () => structuredClone(checkpoints),
  };
  return { consent, checkpointStore };
}

/** Fixed, distinct ids and salts, so the sample is reproducible. */
function fixedSources() {
  let ids = 0;
  let salts = 0;
  return {
    newId: () => {
      const h = createHash("sha256").update(`sample-id-${++ids}`).digest("hex");
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
    },
    random: (n: number) => createHash("sha256").update(`sample-salt-${++salts}`).digest().subarray(0, n),
  };
}

async function build(): Promise<SampleLedger> {
  const keys = sampleKeys();
  const ctx = { workspaceId: SAMPLE_WORKSPACE_ID, clockOffsetDays: 0 };
  let tick = 0;
  const system = () => new Date(SAMPLE_START + tick++ * 7 * 60_000);
  const src = fixedSources();
  const { consent, checkpointStore } = memoryStores(SAMPLE_KEY_ID);
  const ledger = createLedger({ store: consent, system, newId: src.newId });
  const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys, signingKeyId: SAMPLE_KEY_ID, random: src.random, newId: src.newId }), ledger, store: consent, system });

  // Seq 1 and 2: the holder signs up at the booth for follow-ups by email and event updates on WhatsApp.
  const evidenceRef = `event:${SAMPLE_EVENT.id};form:${src.newId()}`;
  await recorder.recordSelfQr(
    {
      personId: SAMPLE_HOLDER.id,
      noticeVersion: "sample-v1",
      personal: { name: SAMPLE_HOLDER.name, email: SAMPLE_HOLDER.email, phone: SAMPLE_HOLDER.phone },
      ticks: [
        { purpose: "follow_up", channel: "email" },
        { purpose: "event_updates", channel: "whatsapp" },
      ],
      evidenceRef,
    },
    ctx,
  );
  // Seq 3: another visitor gives a card at the stall (voluntary provision, follow-up only).
  await recorder.recordCardGiven({ personId: SAMPLE_OTHER.id, channel: "email", noticeVersion: "sample-v1", personal: { name: SAMPLE_OTHER.name, email: SAMPLE_OTHER.email }, capturedBy: SAMPLE_STAFF }, ctx);
  // Seq 4: the holder withdraws event updates on their receipt link.
  await recorder.recordWithdrawal({ personId: SAMPLE_HOLDER.id, purpose: "event_updates", actor: `person:${SAMPLE_HOLDER.id}` }, ctx);
  // The signed checkpoint of the head, as the hourly job writes it.
  const checkpoint = await createCheckpointWriter({ store: checkpointStore, keys, system, newId: src.newId }).writeIfMoved(ctx);
  if (!checkpoint) throw new Error("the sample checkpoint was not written");

  const exported = await createLedgerExporter({ store: consent, keys, checkpoints: checkpointStore }).export(ctx);
  const receipts = await consent.allReceipts(SAMPLE_WORKSPACE_ID);
  const events = await consent.allEvents(SAMPLE_WORKSPACE_ID);
  const copy = withReceiptFields(exported, receipts);
  const initial = plainResult(verifyLedger(copy, { trustedPublicKeys: samplePublicKeys() }));
  if (!initial.ok) throw new Error(`the sample ledger does not verify: ${initial.reason}`);

  const mine = receipts.filter((r) => r.personId === SAMPLE_HOLDER.id);
  const first = mine[0];
  const passport = buildReceiptPage({
    business: SAMPLE_BUSINESS,
    first,
    mine,
    events: events.filter((e) => mine.some((r) => r.id === e.receiptId)),
    where: SAMPLE_EVENT.place,
    candidates: { name: SAMPLE_HOLDER.name, organisation: null, emails: [SAMPLE_HOLDER.email], phones: [SAMPLE_HOLDER.phone] },
    chain: { ok: true, brokenAt: null },
  });
  return { export: exported, copy, initial, receipts, events, checkpoint, passport, labels: PURPOSE_LABELS };
}

let cached: Promise<SampleLedger> | undefined;

/** The sample ledger, built on first use and kept for the life of the process. A failed build is retried on the next call. */
export function sampleLedger(): Promise<SampleLedger> {
  cached ??= build().catch((e) => {
    cached = undefined;
    throw e;
  });
  return cached;
}
