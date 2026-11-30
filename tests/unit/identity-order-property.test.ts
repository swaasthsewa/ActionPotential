// Property 4 (AC-P4): automatic identity resolution gives the same people whatever the import order.
// Validates AC-R8.4. Seeded PRNG; FAST_CHECK_SEED replays a run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createIdentityResolver, createInMemoryIdentityStore, type SourceItem } from "../../src/modules/identity/index.ts";
import { CTX, mulberry32 } from "./consent-fakes.ts";

const ITERATIONS = 150;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261204) >>> 0;

function randomItems(rnd: () => number, n: number): SourceItem[] {
  const int = (k: number) => Math.floor(rnd() * k);
  const emails = ["a@x.com", "A@X.com", "b@x.com", "info@x.com", "Info@x.com", "c@y.org", null, null];
  const phones = ["9876543210", "+91 98765 43210", "09876543211", "9876543212", "+442079460958", null, null];
  const names = ["Asha Rao", "asha  rao", "Ravi", "Meera", "Sam", null];
  const orgs = ["Lotus", "lotus", "Acme", null];
  return Array.from({ length: n }, (_, i) => ({
    id: `s${String(i).padStart(2, "0")}`,
    name: names[int(names.length)],
    organisation: orgs[int(orgs.length)],
    email: emails[int(emails.length)],
    phone: phones[int(phones.length)],
    facts: rnd() < 0.5 ? [{ kind: "k", value: String(int(3)) }] : [],
  }));
}

function shuffle<T>(rnd: () => number, xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// People compared up to id: drop ids, keep content, sort.
const canon = (people: { id: string }[]) => people.map(({ id: _id, ...rest }) => JSON.stringify(rest)).sort();

test(`identity resolution is order-independent (${ITERATIONS} iterations, seed ${seed})`, async () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const rnd = mulberry32(seed + i);
    const items = randomItems(rnd, 2 + Math.floor(rnd() * 14));
    const where = `seed ${seed}, iteration ${i}`;
    const run = async (order: SourceItem[]) => createIdentityResolver({ store: createInMemoryIdentityStore() }).resolve(order, CTX);
    const base = await run(items);
    for (let k = 0; k < 3; k++) {
      const other = await run(shuffle(rnd, items));
      assert.deepEqual(canon(other.people), canon(base.people), `people differ; ${where}`);
      assert.deepEqual(
        other.proposals.map((p) => [p.rule, p.value]).sort(),
        base.proposals.map((p) => [p.rule, p.value]).sort(),
        `proposals differ; ${where}`,
      );
      assert.equal(other.merges.length, base.merges.length, `merge count differs; ${where}`);
    }
  }
});
