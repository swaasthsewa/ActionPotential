// Postgres test of the demo sign-in targets (CR-01 tasks 37.2 and 38.1): CR1-R24.3, CR1-R25.4, Addendum 15.6. SKIPPED unless
// AP_TEST_DATABASE_URL is set. One owner copy and one booth-staff copy are made as the demo route makes them; each copy-only
// target (Expo Mode, the stitched person, the card X-ray) resolves to a page of that copy, never of another copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { signInAsPersona } from "../../src/modules/demo/index.ts";
import { createPgDemoStore, demoBoothEvent, demoNextLookupsFor, demoPersonByName } from "../../src/modules/demo/pg-store.ts";
import { parseDemoNext, resolveDemoNext, type DemoNextLookups } from "../../src/views/demo-next.ts";
import { asRole, openPool, skip, type Pool } from "./pg-helpers.ts";

const MASTER = "test-master-key-not-a-secret-0123456789";
const as = (pool: Pool, role: string): Pick<TxClient, "query"> => ({ query: (sql, params) => asRole(pool, role, null, (q) => q(sql, params as unknown[])) as never });
// The lookups the demo routes use (src/web-data.ts demoNextLookups).
const lookups = (client: TxClient, ws: string): DemoNextLookups => demoNextLookupsFor(client, ws);
const target = (raw: string) => {
  const n = parseDemoNext(raw);
  assert.ok(n, raw);
  return n;
};

test("each copy-only target opens the page in the visitor's own copy, and a copy without it falls back to the list", { skip }, async () => {
  const app = await openPool("ap_app");
  try {
    const client = createPgTx(app as unknown as PgPool).client;
    const store = createPgDemoStore(client, as(app, "ap_web_login"), { masterKey: MASTER });
    const owner = await signInAsPersona(store, "owner", { masterKey: MASTER });
    const other = await signInAsPersona(store, "owner", { masterKey: MASTER });
    const staff = await signInAsPersona(store, "booth_staff", { masterKey: MASTER });
    const ws = owner.plan.workspace.id;
    const q = async (sql: string, params: unknown[]) => (await asRole(app, "ap_app", ws, (run) => run(sql, params))).rows;

    const priya = await demoPersonByName(client, ws, "Priya Nair");
    const rohan = await demoPersonByName(client, ws, "Rohan Mehta");
    assert.ok(priya && rohan);
    assert.equal((await q("SELECT display_name FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, priya]))[0]?.display_name, "Priya Nair");
    assert.notEqual(priya, await demoPersonByName(client, other.plan.workspace.id, "Priya Nair"), "another copy has its own row");

    const l = lookups(client, ws);
    assert.equal(await resolveDemoNext(target("stitch"), l), `/people/${priya}`);
    assert.equal(await resolveDemoNext(target("card-xray"), l), `/people/${rohan}#card-xray`);
    // Expo Mode opens on the copy's most recent trade show: the Delhi expo of the plan.
    const expo = owner.plan.events.find((e) => e.key === "expo");
    assert.ok(expo);
    assert.equal(await resolveDemoNext(target("expo"), l), `/capture/${expo.id}`);
    const staffExpo = staff.plan.events.find((e) => e.key === "expo");
    assert.ok(staffExpo);
    assert.equal(await resolveDemoNext(target("expo"), lookups(client, staff.plan.workspace.id)), `/capture/${staffExpo.id}`);
    // W6-04 (CR2-R32.9): the admissions officer's copy has no trade show, so Expo Mode opens on its college fair.
    const officer = await signInAsPersona(store, "admissions_officer", { masterKey: MASTER });
    const fair = officer.plan.events.find((e) => e.key === "college_fair");
    assert.ok(fair);
    assert.equal(await resolveDemoNext(target("expo"), lookups(client, officer.plan.workspace.id)), `/capture/${fair.id}`);
    // The booth visitor of the demo actions stays a trade show: the officer's copy still has none.
    assert.equal(await demoBoothEvent(client, officer.plan.workspace.id), null);
    // The booth-staff copy has its own Priya Nair (the earlier expo's saved card) but not the owner's cases, so the card X-ray
    // target falls back to /people.
    const staffPriya = await demoPersonByName(client, staff.plan.workspace.id, "Priya Nair");
    assert.ok(staffPriya && staffPriya !== priya);
    assert.equal(await resolveDemoNext(target("card-xray"), lookups(client, staff.plan.workspace.id)), "/people");
    assert.equal(await demoPersonByName(client, ws, "Nobody Here"), null);
  } finally {
    await app.end();
  }
});
