// The Passport wallet's names on /consent against a real Postgres (CR-02 W1-I1): CR2-R15.1, AC-P1. The reader returns the display
// names of the workspace's own people only; another workspace's ids read as nothing under forced RLS. The full page view is built
// as app/consent/page.tsx builds it. SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: the ledger is append-only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgWalletNames } from "../../src/views/consent-wallet-store.ts";
import { consentPageView } from "../../src/views/consent.ts";
import { skip } from "./pg-helpers.ts";
import { KEY_ID, newTrustWorkspace, openAppPool, seedPerson, trustServices } from "./trust-pg-fixtures.ts";

test("names come from the workspace's own people, never another workspace's; the page view shows them in the wallet", { skip }, async () => {
  const pool = await openAppPool();
  try {
    const s = trustServices(pool);
    const a = await newTrustWorkspace(s.client, { name: "Wallet A" });
    const b = await newTrustWorkspace(s.client, { name: "Wallet B" });
    const tag = `Wal${randomUUID().slice(0, 6)}`;
    const p = await seedPerson(s, a, tag, 31, { receipts: ["card"] });
    const names = createPgWalletNames(s.client);

    assert.deepEqual([...(await names(a.ws, [p.id, "not-a-uuid"])).entries()], [[p.id, p.name]]);
    assert.equal((await names(b.ws, [p.id])).size, 0, "workspace B cannot read workspace A's person");
    assert.equal((await names(a.ws, [])).size, 0);

    const v = await consentPageView("owner", a.ws, { store: s.consent, exporter: s.exporter, keys: s.keys, signingKeyId: async () => KEY_ID, personNames: names });
    assert.equal(v.state, "ready");
    assert.equal(v.wallet?.latest[0].person, p.name);
    assert.equal(v.wallet?.latest[0].href, `/people/${p.id}`);
    assert.equal(v.wallet?.chain?.tone, "leaf");
  } finally {
    await pool.end();
  }
});
