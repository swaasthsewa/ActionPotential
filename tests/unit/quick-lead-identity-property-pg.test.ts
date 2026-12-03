// CR2-P8 (CR-02 W2-C4; CR2-R20.2): no quick lead adds an identity to an existing person or re-activates a withdrawn one, and
// none is ever merged automatically. Against a real Postgres: each iteration makes a workspace with a few people (active or
// withdrawn, some made by earlier quick leads) holding phones and emails drawn from a small pool, then adds quick leads whose
// details often collide with theirs. After each lead:
//   * every person who existed before keeps exactly the identities and the status they had;
//   * no merge exists;
//   * the lead is matched exactly when its email or phone was already held, or the same name at the same organisation is listed,
//     and then it has an open review item and no receipt; otherwise it holds every detail it was given.
// SKIPPED unless AP_TEST_DATABASE_URL is set. Seeded PRNG (mulberry32); set FAST_CHECK_SEED to replay. Synthetic data only.
// DATA LEFT BEHIND: one workspace per iteration (the ledger is append-only). Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgManualPeople } from "../../src/modules/people/manual-pg.ts";
import { enteredBy } from "../../src/modules/people/manual.ts";
import type { ManualConsentMethod } from "../../src/modules/people/contracts.ts";
import { mulberry32 } from "./consent-fakes.ts";
import { skip, type Row } from "./pg-helpers.ts";
import { MASTER, newTrustWorkspace, openAppPool, reservedPhone, trustServices } from "./trust-pg-fixtures.ts";

const ITERATIONS = 100;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261208) >>> 0;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

const PHONES = Array.from({ length: 5 }, (_, i) => reservedPhone(8100 + i));
const EMAILS = Array.from({ length: 5 }, (_, i) => `p8.person${i}@example.com`);
const NAMES = ["Asha Rao", "Ravi Kumar", "Meena Iyer"];
const ORGS = ["Rao Traders", "Kumar Stationers", null];
const METHODS: ManualConsentMethod[] = ["staff_verbal", "card_given", "ask_via_qr"];

interface Snapshot {
  people: Map<string, string>;
  identities: Map<string, string>;
  listed: { name: string; org: string | null }[];
}

async function snapshot(client: TxClient, ws: string): Promise<Snapshot> {
  return withWorkspace(client, ws, async (tx) => {
    const people = rowsOf(await tx.query("SELECT id, status FROM people WHERE workspace_id = $1::uuid", [ws]));
    const ids = rowsOf(await tx.query("SELECT person_id, kind, value_normalised FROM identities WHERE workspace_id = $1::uuid", [ws]));
    const listed = rowsOf(
      await tx.query(
        "SELECT p.display_name, o.name AS org FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id WHERE p.workspace_id = $1::uuid AND p.status <> 'erased' " +
          "AND NOT EXISTS (SELECT 1 FROM merges m WHERE m.workspace_id = p.workspace_id AND m.merged_person_id = p.id AND m.status = 'applied')",
        [ws],
      ),
    );
    return {
      people: new Map(people.map((p) => [String(p.id), String(p.status)])),
      identities: new Map(ids.map((i) => [`${i.kind}:${i.value_normalised}`, String(i.person_id)])),
      listed: listed.map((l) => ({ name: String(l.display_name), org: l.org == null ? null : String(l.org) })),
    };
  });
}

test(`CR2-P8: a quick lead never adds an identity to an existing person, re-activates a withdrawn one or merges (${ITERATIONS} iterations, seed ${seed})`, { skip }, async () => {
  const pool = await openAppPool();
  try {
    const s = trustServices(pool);
    const add = createPgManualPeople({ client: s.client, masterKey: MASTER });
    const rnd = mulberry32(seed);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
    const seen = { matched: 0, fresh: 0, withdrawnMatched: 0 };

    for (let i = 0; i < ITERATIONS; i++) {
      const w = await newTrustWorkspace(s.client, { name: `p8-${i}` });
      // A few people made outside the quick lead, some withdrawn, each holding details from the pool.
      const existingCount = Math.floor(rnd() * 3);
      await withWorkspace(s.client, w.ws, async (tx) => {
        for (let k = 0; k < existingCount; k++) {
          const id = randomUUID();
          await tx.query("INSERT INTO people (id, workspace_id, display_name, status) VALUES ($1::uuid, $2::uuid, $3, $4)", [id, w.ws, pick(NAMES), rnd() < 0.4 ? "withdrawn" : "active"]);
          if (rnd() < 0.7) await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'phone', $3) ON CONFLICT DO NOTHING", [w.ws, id, pick(PHONES)]);
          if (rnd() < 0.5) await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3) ON CONFLICT DO NOTHING", [w.ws, id, pick(EMAILS)]);
        }
      });
      const leads = 1 + Math.floor(rnd() * 4);
      for (let k = 0; k < leads; k++) {
        const before = await snapshot(s.client, w.ws);
        const ph = rnd() < 0.7 ? pick(PHONES) : undefined;
        const em = rnd() < 0.5 || !ph ? pick(EMAILS) : undefined;
        const name = pick(NAMES);
        const org = pick(ORGS);
        const method = pick(METHODS);
        const r = await add({ name, ...(ph ? { phone: ph } : {}), ...(em ? { email: em } : {}), ...(org ? { organisation: org } : {}), consentMethod: method }, enteredBy(w.ctx, w.staff));
        const after = await snapshot(s.client, w.ws);
        const label = `iteration ${i}, lead ${k}`;

        assert.equal(before.people.has(r.personId), false, `${label}: a new person row`);
        assert.equal(after.people.get(r.personId), "active", `${label}: the new person is active`);
        for (const [id, status] of before.people) assert.equal(after.people.get(id), status, `${label}: ${id} keeps status ${status}`);
        for (const [key, owner] of before.identities) assert.equal(after.identities.get(key), owner, `${label}: ${key} stays with its holder`);
        for (const [key, owner] of after.identities) {
          if (!before.identities.has(key)) assert.equal(owner, r.personId, `${label}: a new identity ${key} belongs to the new person only`);
        }
        const merges = rowsOf(await withWorkspace(s.client, w.ws, (tx) => tx.query("SELECT count(*)::int AS n FROM merges WHERE workspace_id = $1::uuid", [w.ws])))[0]?.n;
        assert.equal(merges, 0, `${label}: never an automatic merge`);

        const contactHeld = (ph !== undefined && before.identities.has(`phone:${ph}`)) || (em !== undefined && before.identities.has(`email:${em}`));
        const nameHeld = org !== null && before.listed.some((p) => p.name.toLowerCase() === name.toLowerCase() && (p.org ?? "").toLowerCase() === org.toLowerCase());
        assert.equal(r.matched !== undefined, contactHeld || nameHeld, `${label}: matched exactly when a detail or the name at the organisation was there`);
        const receipts = await s.consent.receiptsForPerson(w.ws, r.personId);
        const items = rowsOf(
          await withWorkspace(s.client, w.ws, (tx) =>
            tx.query("SELECT ri.resolution, f.value ->> 'matchedPersonId' AS matched FROM review_items ri JOIN facts f ON f.id = ri.fact_id WHERE ri.workspace_id = $1::uuid AND ri.source_ref = $2", [w.ws, `manual:${r.personId}`]),
          ),
        );
        if (r.matched) {
          seen.matched++;
          if (before.people.get(r.matched.id) === "withdrawn") seen.withdrawnMatched++;
          assert.ok(before.people.has(r.matched.id), `${label}: matched someone who existed`);
          assert.deepEqual(receipts, [], `${label}: no basis while a reviewer decides`);
          assert.deepEqual(items.map((x) => [x.resolution, x.matched]), [[null, r.matched.id]], `${label}: one open review item naming the match`);
        } else {
          seen.fresh++;
          assert.deepEqual(items, [], `${label}: no review item`);
          if (ph) assert.equal(after.identities.get(`phone:${ph}`), r.personId, `${label}: holds its phone`);
          if (em) assert.equal(after.identities.get(`email:${em}`), r.personId, `${label}: holds its email`);
          assert.equal(receipts.length, method === "ask_via_qr" ? 0 : [ph, em].filter(Boolean).length, `${label}: the capture flow's receipts`);
        }
      }
    }
    assert.ok(seen.matched > 20 && seen.fresh > 20 && seen.withdrawnMatched > 0, `both paths ran: ${JSON.stringify(seen)}`);
  } finally {
    await pool.end();
  }
});
