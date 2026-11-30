// Property 8 (AC-P8a): single-change tamper detection. Validates AC-R12.6a, AC-R13.5, AC-R37.9.
// Property 14 (AC-P13), in-memory model only: concurrent appends form one gap-free chain. Validates AC-R12.2b, AC-R37.7.
// The real-Postgres run of Property 14 (task 14.3) is NOT done: this models the per-workspace lock with a promise queue.
// fast-check is not installed, so this uses a seeded PRNG. Set FAST_CHECK_SEED to replay a run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyLedger, type LedgerExport, type VerifyResult } from "../../src/modules/consent/verifier/index.ts";
import { genesisHash } from "../../src/modules/consent/ledger/index.ts";
import { build, CTX, STAFF, WS, WS2 } from "./consent-fakes.ts";

const ITERATIONS = 150;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261201) >>> 0;
const person = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const flip = (h: string, at: number) => h.slice(0, at) + (h[at] === "a" ? "b" : "a") + h.slice(at + 1);

type Mutation = "digest" | "order" | "hash" | "signature";
const MUTATIONS: Mutation[] = ["digest", "order", "hash", "signature"];
const breakSeq = (r: VerifyResult) => (r.ok ? null : r.firstBreakSeq);

test(`single-change tamper is detected at that event, stored and exported (${ITERATIONS} iterations, seed ${seed})`, async () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const b = build({ seed: seed + i });
    const int = (n: number) => Math.floor(b.rnd() * n);
    const n = 1 + int(10);
    for (let k = 0; k < n; k++) {
      const p = person(1 + int(3));
      if (k > 0 && b.rnd() < 0.3) {
        await b.recorder.recordWithdrawal({ personId: p, purpose: "follow_up", actor: "person" }, CTX).catch(() => b.recorder.recordCardGiven({ personId: p, channel: "email", noticeVersion: "v1", personal: { name: `n${k}` }, capturedBy: STAFF }, CTX));
      } else {
        await b.recorder.recordCardGiven({ personId: p, channel: "email", noticeVersion: "v1", personal: { name: `n${k}` }, capturedBy: STAFF }, CTX);
      }
    }
    const events = b.events.get(WS)!;
    const target = int(events.length);
    const grantIdx = events.map((e, k) => (e.kind === "granted" ? k : -1)).filter((k) => k >= 0);
    const kind = MUTATIONS[int(MUTATIONS.length)];
    const idx = kind === "signature" ? grantIdx[int(grantIdx.length)] : target;
    const where = `seed ${seed}, iteration ${i}, mutation ${kind}, event ${idx + 1} of ${events.length}`;
    try {
      // Untouched ledger verifies, stored and exported.
      assert.deepEqual(await b.verifier.verifyStored(CTX), { ok: true, keysTrusted: true });
      const exp: LedgerExport = JSON.parse(JSON.stringify(await b.exporter.export(CTX)));
      assert.deepEqual(verifyLedger(exp), { ok: true, keysTrusted: false });

      const at = int(64);
      const apply = (evs: typeof events, rcs: { id: string; payloadDigest?: string; signature: string }[]) => {
        const e = evs[idx];
        if (kind === "digest") e.payloadDigest = flip(e.payloadDigest, at);
        else if (kind === "hash") e.hash = flip(e.hash, at);
        else if (kind === "order") e.seq = e.seq + 1 + int(4);
        else {
          const r = rcs.find((x) => x.id === e.receiptId)!;
          r.signature = flip(r.signature, int(128));
        }
      };
      apply(exp.events, exp.receipts);
      assert.equal(breakSeq(verifyLedger(exp)), idx + 1, "exported copy");

      apply(events, b.receipts.get(WS)!);
      assert.equal(breakSeq(await b.verifier.verifyStored(CTX)), idx + 1, "stored copy");
    } catch (e) {
      throw new Error(`${where}: ${(e as Error).message}`, { cause: e });
    }
  }
});

test(`swapping two neighbouring events is detected at the first of them (${ITERATIONS} iterations, seed ${seed})`, async () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const b = build({ seed: seed + i });
    const int = (n: number) => Math.floor(b.rnd() * n);
    const n = 2 + int(8);
    for (let k = 0; k < n; k++) await b.recorder.recordCardGiven({ personId: person(k + 1), channel: "email", noticeVersion: "v1", personal: {}, capturedBy: STAFF }, CTX);
    const exp = await b.exporter.export(CTX);
    const j = int(n - 1);
    [exp.events[j], exp.events[j + 1]] = [exp.events[j + 1], exp.events[j]];
    assert.equal(breakSeq(verifyLedger(exp)), j + 1, `seed ${seed}, iteration ${i}`);
  }
});

test(`concurrent appends form one gap-free chain per workspace (model, ${ITERATIONS} iterations, seed ${seed})`, async () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const b = build({ seed: seed + i, yieldInHead: true });
    const int = (n: number) => Math.floor(b.rnd() * n);
    const n = 2 + int(14);
    const jobs: Promise<unknown>[] = [];
    const counts = { [WS]: 0, [WS2]: 0 };
    for (let k = 0; k < n; k++) {
      const ws = b.rnd() < 0.7 ? WS : WS2;
      counts[ws]++;
      jobs.push(b.recorder.recordCardGiven({ personId: person(k + 1), channel: "email", noticeVersion: "v1", personal: {}, capturedBy: STAFF }, { workspaceId: ws, clockOffsetDays: 0 }));
    }
    await Promise.all(jobs);
    for (const ws of [WS, WS2] as const) {
      const evs = b.events.get(ws) ?? [];
      const where = `seed ${seed}, iteration ${i}, workspace ${ws}`;
      assert.equal(evs.length, counts[ws], where);
      evs.forEach((e, k) => {
        assert.equal(e.seq, k + 1, where);
        assert.equal(e.prevHash, k === 0 ? genesisHash(ws) : evs[k - 1].hash, where);
      });
      assert.deepEqual(await b.verifier.verifyStored({ workspaceId: ws }), { ok: true, keysTrusted: true }, where);
    }
  }
});
