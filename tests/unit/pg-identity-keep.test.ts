// Postgres test for the IdentityStore save (AC-R8.1, AC-R8.6, AC-R12.4b, AC-R46.7): people made outside identity resolution (a
// Visitor_Form visitor, a card capture, the demo's seeded deal) keep their email and phone rows when an import saves its state.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgIdentityStore, createPgPersonDirectory, identityUuid } from "../../src/modules/identity/pg-store.ts";
import type { IdentityPerson } from "../../src/modules/identity/index.ts";
import { createPgPersonWriter } from "../../src/views/public-store.ts";
import { newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const person = (id: string, emails: string[]): IdentityPerson => ({ id, name: id, organisation: null, emails, phones: [], facts: [], sourceItemIds: [id] });

test("an import's save keeps a visitor's identities and does not take their address; its own rows are replaced", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const client = poolClient(pool);
    const shared = `${randomUUID()}@example.test`;
    const own = `${randomUUID()}@example.test`;
    const visitor = await createPgPersonWriter(client).ensure(ws, { name: "Visitor", organisation: null, phone: null, email: shared }, { via: "visitor_form", ctx: { workspaceId: ws, clockOffsetDays: 0 } });
    const store = createPgIdentityStore(client);
    const dir = createPgPersonDirectory(client);

    await store.save(ws, { people: [person("p_a", [shared]), person("p_b", [own])], merges: [], proposals: [] });
    assert.equal((await dir.get(ws, visitor))?.email, shared, "the visitor keeps the address");
    assert.equal((await dir.get(ws, "p_a"))?.email, null, "the imported person does not take it");
    assert.equal((await dir.get(ws, "p_b"))?.email, own);

    // A later save without p_b removes p_b's row (it is the store's own), and the visitor is untouched again.
    await store.save(ws, { people: [person("p_a", [shared])], merges: [], proposals: [] });
    assert.equal((await dir.get(ws, "p_b"))?.email, null);
    assert.equal((await dir.get(ws, visitor))?.email, shared);
    assert.notEqual(identityUuid(ws, "p_a"), visitor);
  } finally {
    await pool.end();
  }
});
