// CR2-P2 (CR2-R9.4, W1-B3): every draft exists only if the Consent_Gate allowed its own purpose and channel at creation.
// Property test over purposes, channels, origins and bases (self QR ticks, card given, staff verbal, withdrawals, minors), with
// a withdrawal that sometimes lands between composeDraft's first gate check and the insert. Seeded PRNG (mulberry32, no
// fast-check), at least 100 runs; FAST_CHECK_SEED replays a run and the seed is printed in every failure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHANNELS, PURPOSES } from "../../src/modules/drafts/index.ts";
import { DRAFT_ORIGINS } from "../../src/modules/drafts/contracts.ts";
import { useOf } from "../../src/modules/drafts/index.ts";
import { createComposer } from "../../src/modules/drafts/compose.ts";
import type { ConsentGate } from "../../src/modules/consent/gate/index.ts";
import { buildDrafts } from "./drafts-fakes.ts";
import { CTX, STAFF } from "./consent-fakes.ts";

const RUNS = 120;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261203) >>> 0;
const person = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

test(`CR2-P2: a stored draft always had an allowing gate decision for its own purpose and channel (${RUNS} runs, seed ${seed})`, async () => {
  let made = 0;
  let refused = 0;
  let raced = 0;
  for (let run = 0; run < RUNS; run++) {
    const people = [1, 2, 3].map((n) => ({ id: person(n), status: "active" as const, phoneE164: n === 3 ? null : "+919999901030", email: "p@example.com" }));
    const b = buildDrafts({ seed: seed + run, people });
    const int = (n: number) => Math.floor(b.rnd() * n);
    const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)];
    const trace: string[] = [];
    const where = () => `seed ${seed}, run ${run}; replay with FAST_CHECK_SEED=${seed} and look at run ${run}; steps: ${trace.join(" | ")}`;
    let race: { personId: string; purpose: (typeof PURPOSES)[number] } | null = null;
    const gate: ConsentGate = {
      allow: async (a, ctx) => {
        const r = await b.gate.allow(a, ctx);
        b.gateCalls.push({ personId: a.personId, purpose: a.purpose, channel: a.channel, allowed: r.allowed });
        // A withdrawal that commits after composeDraft's own check and before the insert.
        if (race && r.allowed) {
          const w = race;
          race = null;
          await b.recorder.recordWithdrawal({ personId: w.personId, purpose: w.purpose, actor: "person" }, CTX).catch(() => {});
        }
        return r;
      },
    };
    const compose = createComposer({ drafts: b.drafts, gate, people: b.people, ownIdentifiers: async () => ({ phones: [], emails: [], gstins: [], skus: [] }), saidNo: async () => false });
    const steps = 5 + int(20);
    for (let k = 0; k < steps; k++) {
      const p = person(1 + int(3));
      const purpose = pick(PURPOSES);
      const channel = pick(CHANNELS);
      const r = b.rnd();
      if (r < 0.25) {
        const kind = int(3);
        trace.push(`grant:${kind}:${p.slice(-1)}:${purpose}:${channel}`);
        const personal = { email: "p@example.com" };
        if (kind === 0) await b.recorder.recordSelfQr({ personId: p, noticeVersion: "v1", personal, ticks: [{ purpose, channel }] }, CTX);
        else if (kind === 1) await b.recorder.recordCardGiven({ personId: p, channel, noticeVersion: "v1", personal, capturedBy: STAFF }, CTX);
        else await b.recorder.recordStaffVerbal({ personId: p, channel, noticeVersion: "v1", personal, capturedBy: STAFF }, CTX);
      } else if (r < 0.33) {
        trace.push(`withdraw:${p.slice(-1)}:${purpose}`);
        await b.recorder.recordWithdrawal({ personId: p, purpose, actor: "person" }, CTX).catch(() => {});
      } else if (r < 0.37) {
        trace.push(`minor:${p.slice(-1)}`);
        b.minors.add(p);
      } else {
        const origin = pick(DRAFT_ORIGINS);
        // The origin decides the gate use (useOf: revival, guardian and campaign; CR2-R25.1, CR2-P4).
        const use = useOf(origin);
        const expected = await b.gate.allow({ personId: p, purpose, channel, ...(use ? { use } : {}) }, CTX);
        const racing = b.rnd() < 0.15;
        if (racing) race = { personId: p, purpose };
        const before = b.draftRows.size;
        const callsBefore = b.gateCalls.length;
        trace.push(`compose:${p.slice(-1)}:${purpose}:${channel}:${origin}${racing ? ":race" : ""}`);
        const res = await compose({ personId: p, purpose, channel, origin, body: "Hello, thank you for your time." }, CTX);
        const raceLanded = racing && race === null;
        race = null;
        const noChannel = origin !== "guardian" && channel === "whatsapp" && p === person(3);
        if (res.ok) {
          made++;
          assert.equal(b.draftRows.size, before + 1, `one row per draft; ${where()}`);
          assert.equal(res.draft.status, "waiting", where());
          assert.equal(res.draft.origin, origin, where());
          const last = b.gateCalls.slice(callsBefore).filter((c) => c.personId === p && c.purpose === purpose && c.channel === channel).at(-1);
          assert.ok(last?.allowed, `stored without an allowing gate decision at the insert; ${where()}`);
          assert.ok(expected.allowed && !noChannel && !raceLanded, `a draft the gate would refuse was made; ${where()}`);
        } else {
          refused++;
          assert.equal(b.draftRows.size, before, `a refusal stored a draft; ${where()}`);
          assert.ok(!expected.allowed || noChannel || raceLanded, `an allowed draft was refused (${res.blocked.reason}); ${where()}`);
          if (raceLanded) raced++;
        }
      }
    }
    for (const d of b.draftRows.values()) assert.equal(d.status, "waiting", `no blocked draft is ever stored; ${where()}`);
  }
  // The generator reached both sides and the race, so the property was not vacuous.
  assert.ok(made > 0 && refused > 0 && raced > 0, `made ${made}, refused ${refused}, raced ${raced}, seed ${seed}`);
});
