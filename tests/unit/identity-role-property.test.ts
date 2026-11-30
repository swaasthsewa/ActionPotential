// Property 15 (AC-P14): no automatic merge joins people on a role address or on a phone held by 3 or more names; those are
// proposals. Genuine shared contacts still merge. Validates AC-R8.5. Seeded PRNG; FAST_CHECK_SEED replays a run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ROLE_LOCAL_PARTS, createIdentityResolver, createInMemoryIdentityStore, type SourceItem } from "../../src/modules/identity/index.ts";
import { CTX, mulberry32 } from "./consent-fakes.ts";

function shuffle<T>(rnd: () => number, xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const ITERATIONS = 150;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261205) >>> 0;

test(`role addresses and crowded phones propose; genuine contacts merge (${ITERATIONS} iterations, seed ${seed})`, async () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const rnd = mulberry32(seed + i);
    const int = (n: number) => Math.floor(rnd() * n);
    const where = `seed ${seed}, iteration ${i}`;
    const items: SourceItem[] = [];
    const roleGroups: string[][] = [];
    const crowdGroups: string[][] = [];
    const genuineGroups: string[][] = [];
    let n = 0;
    const next = () => `s${String(n++).padStart(3, "0")}`;
    let phoneSeq = 0;
    const uniquePhone = () => `+9198000${String(10000 + phoneSeq++)}`;
    for (let g = 0, groups = 1 + int(3); g < groups; g++) {
      const local = ROLE_LOCAL_PARTS[int(ROLE_LOCAL_PARTS.length)];
      const ids = Array.from({ length: 2 + int(3) }, () => next());
      ids.forEach((id) => items.push({ id, name: `Role ${id}`, email: `${rnd() < 0.5 ? local.toUpperCase() : local}@firm${g}.com`, phone: uniquePhone() }));
      roleGroups.push(ids);
    }
    for (let g = 0, groups = 1 + int(3); g < groups; g++) {
      const phone = uniquePhone();
      const ids = Array.from({ length: 3 + int(3) }, () => next());
      ids.forEach((id) => items.push({ id, name: `Crowd ${id}`, phone: rnd() < 0.5 ? phone : phone.replace("+91", "0"), email: `${id}@own.com` }));
      crowdGroups.push(ids);
    }
    for (let g = 0, groups = 1 + int(3); g < groups; g++) {
      const ids = Array.from({ length: 2 + int(3) }, () => next());
      const viaEmail = rnd() < 0.5;
      const phone = uniquePhone();
      ids.forEach((id) =>
        items.push({
          id,
          name: `Genuine ${g}`,
          email: viaEmail ? `Real${g}@own.com` : `${id}@own.com`,
          phone: viaEmail ? uniquePhone() : phone,
        }),
      );
      genuineGroups.push(ids);
    }
    const r = await createIdentityResolver({ store: createInMemoryIdentityStore() }).resolve(shuffle(rnd, items), CTX);
    const personOf = (itemId: string) => r.people.find((p) => p.sourceItemIds.includes(itemId))!;
    for (const ids of [...roleGroups, ...crowdGroups]) {
      assert.equal(new Set(ids.map((id) => personOf(id).id)).size, ids.length, `a role or crowded join was merged; ${where}`);
      const rule = roleGroups.includes(ids) ? "role_email" : "shared_phone_many_names";
      for (let a = 0; a < ids.length; a++) {
        for (let b = a + 1; b < ids.length; b++) {
          const pair = [personOf(ids[a]).id, personOf(ids[b]).id].sort();
          assert.ok(r.proposals.some((p) => p.rule === rule && p.personIds.join() === pair.join()), `no ${rule} proposal for ${pair}; ${where}`);
        }
      }
    }
    for (const ids of genuineGroups) assert.equal(new Set(ids.map((id) => personOf(id).id)).size, 1, `genuine contact not merged; ${where}`);
    for (const m of r.merges) {
      assert.ok(!ROLE_LOCAL_PARTS.some((l) => m.value.startsWith(`${l}@`)), `merge on a role address; ${where}`);
      assert.ok(!crowdGroups.flat().some((id) => m.snapshot.merged.sourceItemIds.includes(id) && m.snapshot.survivor.sourceItemIds.some((s) => s !== id && crowdGroups.flat().includes(s))), where);
    }
  }
});
