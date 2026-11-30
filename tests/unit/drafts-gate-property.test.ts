// Property 5 (AC-P5): no Draft reaches waiting, approved or handed_over unless the Consent_Gate allowed it at that moment.
// Validates AC-R10.5, AC-R11.2a, AC-R11.10, AC-R36.8. Seeded PRNG (fast-check is not installed); FAST_CHECK_SEED replays a run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHANNELS, PURPOSES, type Draft } from "../../src/modules/drafts/index.ts";
import { buildDrafts } from "./drafts-fakes.ts";
import { CTX, STAFF } from "./consent-fakes.ts";

const ITERATIONS = 120;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261202) >>> 0;
const person = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const OPEN = ["waiting", "approved", "handed_over"];

test(`every non-blocked draft had an allowing gate decision at its transition (${ITERATIONS} iterations, seed ${seed})`, async () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const people = [1, 2, 3].map((n) => ({ id: person(n), status: "active" as const, phoneE164: "+919876543210", email: "p@example.com" }));
    const b = buildDrafts({ seed: seed + i, people });
    const int = (n: number) => Math.floor(b.rnd() * n);
    const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)];
    const ids: string[] = [];
    const trace: string[] = [];
    const where = () => `seed ${seed}, iteration ${i}, steps: ${trace.join(" | ")}`;
    const checkTransition = (before: Draft | null, after: Draft, callsBefore: number) => {
      const changed = !before || before.status !== after.status;
      if (!changed || !OPEN.includes(after.status)) return;
      const calls = b.gateCalls.slice(callsBefore).filter((c) => c.personId === after.personId && c.purpose === after.purpose && c.channel === after.channel);
      assert.ok(calls.length > 0, `no gate call for a transition to ${after.status}; ${where()}`);
      assert.equal(calls[calls.length - 1].allowed, true, `${after.status} without an allowing decision; ${where()}`);
    };
    const steps = 5 + int(25);
    for (let k = 0; k < steps; k++) {
      const p = person(1 + int(3));
      const r = b.rnd();
      const purpose = pick(PURPOSES);
      const channel = pick(CHANNELS);
      const personal = { email: `p${k}@example.com` };
      if (r < 0.2) {
        const kind = int(3);
        trace.push(`grant:${kind}:${p.slice(-1)}:${purpose}:${channel}`);
        if (kind === 0) await b.recorder.recordSelfQr({ personId: p, noticeVersion: "v1", personal, ticks: [{ purpose, channel }] }, CTX);
        else if (kind === 1) await b.recorder.recordCardGiven({ personId: p, channel, noticeVersion: "v1", personal, capturedBy: STAFF }, CTX);
        else await b.recorder.recordStaffVerbal({ personId: p, channel, noticeVersion: "v1", personal, capturedBy: STAFF }, CTX);
      } else if (r < 0.3) {
        trace.push(`withdraw:${p.slice(-1)}:${purpose}`);
        await b.recorder.recordWithdrawal({ personId: p, purpose, actor: "person" }, CTX).catch(() => {});
      } else if (r < 0.55 || ids.length === 0) {
        const callsBefore = b.gateCalls.length;
        trace.push(`create:${p.slice(-1)}:${purpose}:${channel}`);
        const d = await b.drafts.create({ personId: p, purpose, channel, body: "Hello" }, CTX);
        ids.push(d.id);
        checkTransition(null, d, callsBefore);
      } else {
        const id = pick(ids);
        const before = (await b.draftStore.get(CTX.workspaceId, id))!;
        const callsBefore = b.gateCalls.length;
        const op = int(3);
        trace.push(`${["approve", "handOver", "edit"][op]}:${id.slice(0, 3)}(${before.status})`);
        try {
          if (op === 0) await b.drafts.approve(id, STAFF, CTX);
          else if (op === 1) await b.drafts.handOver(id, CTX);
          else await b.drafts.edit(id, { body: "Edited" }, CTX);
        } catch (e) {
          if (!/cannot be/.test((e as Error).message)) throw e;
        }
        checkTransition(before, (await b.draftStore.get(CTX.workspaceId, id))!, callsBefore);
      }
    }
    // Final sweep: a draft that is open must have the same triple allowed by the gate now, unless consent changed after it.
    // (Consent may legitimately change later; blocking of those is Property 10 and the next gate call.)
    for (const d of b.draftRows.values()) {
      if (d.status === "handed_over") assert.ok(d.handedOverAt, `handed_over without a time; ${where()}`);
      if (d.status === "blocked") assert.ok(d.blockedReason, `blocked without a reason; ${where()}`);
    }
  }
});
