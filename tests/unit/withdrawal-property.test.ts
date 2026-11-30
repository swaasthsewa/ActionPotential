// Property 10 (AC-P9): after a person withdraws a purpose, every waiting or approved draft for it is blocked and no new
// draft for it can be created. Validates AC-R12.4b, AC-R12.4d. Seeded PRNG; FAST_CHECK_SEED replays a run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHANNELS, PURPOSES } from "../../src/modules/drafts/index.ts";
import { buildDrafts } from "./drafts-fakes.ts";
import { CTX, PERSON, STAFF } from "./consent-fakes.ts";

const ITERATIONS = 120;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261203) >>> 0;

test(`withdrawal blocks every open draft for the purpose and later creates (${ITERATIONS} iterations, seed ${seed})`, async () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const b = buildDrafts({ seed: seed + i });
    const int = (n: number) => Math.floor(b.rnd() * n);
    const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)];
    // Consent for every purpose and channel so drafts can start open.
    const ticks = PURPOSES.flatMap((purpose) => CHANNELS.map((channel) => ({ purpose, channel })));
    await b.recorder.recordSelfQr({ personId: PERSON, noticeVersion: "v1", personal: { email: "a@example.com" }, ticks }, CTX);
    const target = pick(PURPOSES);
    const withdrawAll = b.rnd() < 0.2;
    const made: string[] = [];
    for (let k = 0, n = 1 + int(12); k < n; k++) {
      const d = await b.drafts.create({ personId: PERSON, purpose: pick(PURPOSES), channel: pick(CHANNELS), body: "Hi" }, CTX);
      made.push(d.id);
      const r = b.rnd();
      if (r < 0.35) await b.drafts.approve(d.id, STAFF, CTX);
      else if (r < 0.5) await b.drafts.skip(d.id, CTX);
      else if (r < 0.6) {
        await b.drafts.approve(d.id, STAFF, CTX);
        await b.drafts.handOver(d.id, CTX);
      }
    }
    const before = new Map([...b.draftRows].map(([id, d]) => [id, d.status]));
    await b.withdrawal.withdraw({ personId: PERSON, purpose: withdrawAll ? "all" : target, actor: "person" }, CTX);
    const where = `seed ${seed}, iteration ${i}, withdrew ${withdrawAll ? "all" : target}`;
    for (const id of made) {
      const d = b.draftRows.get(id)!;
      const covered = withdrawAll || d.purpose === target;
      const was = before.get(id);
      if (covered && (was === "waiting" || was === "approved")) {
        assert.equal(d.status, "blocked", `open draft not blocked; ${where}`);
        assert.match(d.blockedReason ?? "", /^Withdrawn on \d{1,2} \w{3} at \d\d:\d\d through their receipt link$/, where);
      } else {
        assert.equal(d.status, was, `draft outside the withdrawal changed; ${where}`);
      }
    }
    for (const channel of CHANNELS) {
      for (const purpose of withdrawAll ? PURPOSES : [target]) {
        const n = await b.drafts.create({ personId: PERSON, purpose, channel, body: "Again" }, CTX);
        assert.equal(n.status, "blocked", `new draft for a withdrawn purpose was not blocked; ${where}`);
      }
    }
    if (!withdrawAll) {
      const other = PURPOSES.find((p) => p !== target)!;
      assert.equal((await b.drafts.create({ personId: PERSON, purpose: other, channel: "email", body: "x" }, CTX)).status, "waiting", where);
    }
  }
});
