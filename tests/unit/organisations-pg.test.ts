// Postgres tests for task 7.1 (CR-D04): identity save, the PersonWriter (Visitor_Form) and the capture flow (card job and card
// confirm) store the organisation and set people.organisation_id, one row per organisation name in a workspace however it is
// spelled. CR1-R7.1, AC-R9.1. Also the name rules of src/modules/people/organisations.ts (no database needed).
// SKIPPED (the Postgres cases) unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app).
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import type { Gateway } from "../../src/platform/ai-gateway/index.ts";
import { organisationKey, organisationName } from "../../src/modules/people/organisations.ts";
import { createPgIdentityStore, identityUuid } from "../../src/modules/identity/pg-store.ts";
import type { IdentityPerson } from "../../src/modules/identity/index.ts";
import { createPgPersonWriter } from "../../src/views/public-store.ts";
import { captureHandlers, confirmCardReview } from "../../src/modules/capture/pg-store.ts";
import { CAPTURE_QUEUE } from "../../src/modules/capture/index.ts";
import type { CardRegion } from "../../src/modules/cards/index.ts";
import type { CardReader } from "../../src/modules/cards/reader.ts";
import { asRole, newWorkspace, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";
import { callHandler } from "../../src/platform/jobs/index.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
const ctxOf = (workspaceId: string) => ({ workspaceId, clockOffsetDays: 0 });

/** The person's organisation id and the organisation's stored name. */
async function orgOf(client: TxClient, ws: string, personId: string): Promise<{ id: string | null; name: string | null }> {
  return withWorkspace(client, ws, async (tx) => {
    const r = ((await tx.query(
      "SELECT p.organisation_id, o.name FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid",
      [ws, personId],
    )) as { rows: Row[] }).rows[0];
    return { id: r?.organisation_id == null ? null : String(r.organisation_id), name: r?.name == null ? null : String(r.name) };
  });
}

/** Organisation rows of the workspace whose name has this key. */
async function orgRows(client: TxClient, ws: string, key: string): Promise<number> {
  return withWorkspace(client, ws, async (tx) =>
    Number(((await tx.query("SELECT count(*) AS n FROM organisations WHERE workspace_id = $1::uuid AND lower(btrim(regexp_replace(name, '\\s+', ' ', 'g'))) = $2", [ws, key])) as { rows: Row[] }).rows[0].n),
  );
}

test("organisation names match after trimming, collapsing white space and ignoring case", () => {
  assert.equal(organisationName("  Lakshmi \t Schools\n"), "Lakshmi Schools");
  assert.equal(organisationKey("  LAKSHMI   schools "), "lakshmi schools");
  assert.equal(organisationKey("Lakshmi Schools"), organisationKey("lakshmi  SCHOOLS"));
  assert.notEqual(organisationKey("Lakshmi Schools"), organisationKey("Lakshmi School"));
  assert.equal(organisationName("   "), "");
  assert.equal(organisationName(null), "");
});

test("identity save links each person to one organisation row, however it is spelled", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const client = poolClient(pool);
    const person = (id: string, organisation: string | null): IdentityPerson => ({ id, name: `Person ${id}`, organisation, emails: [`${id}.${ws.slice(0, 8)}@example.test`], phones: [], facts: [], sourceItemIds: [id] });
    const store = createPgIdentityStore(client);
    await store.save(ws, { people: [person("p_a", "  Lakshmi   Schools "), person("p_b", "lakshmi SCHOOLS"), person("p_c", null)], merges: [], proposals: [] });

    const a = await orgOf(client, ws, identityUuid(ws, "p_a"));
    const b = await orgOf(client, ws, identityUuid(ws, "p_b"));
    assert.ok(a.id, "the imported person has an organisation");
    assert.equal(b.id, a.id, "both spellings are the same organisation");
    assert.equal(a.name, "Lakshmi Schools", "stored trimmed, as first written");
    assert.equal(await orgRows(client, ws, "lakshmi schools"), 1);
    assert.equal((await orgOf(client, ws, identityUuid(ws, "p_c"))).id, null);

    // A later save that resolves p_a with no organisation keeps the one held; a new spelling still finds the same row.
    await store.save(ws, { people: [person("p_a", null), person("p_b", "Lakshmi Schools"), person("p_c", "LAKSHMI SCHOOLS")], merges: [], proposals: [] });
    assert.equal((await orgOf(client, ws, identityUuid(ws, "p_a"))).id, a.id);
    assert.equal((await orgOf(client, ws, identityUuid(ws, "p_c"))).id, a.id);
    assert.equal(await orgRows(client, ws, "lakshmi schools"), 1);

    // Another workspace with the same name gets its own row (forced RLS).
    const other = await newWorkspace(pool);
    await store.save(other, { people: [person("p_a", "Lakshmi Schools")], merges: [], proposals: [] });
    const elsewhere = await orgOf(client, other, identityUuid(other, "p_a"));
    assert.ok(elsewhere.id);
    assert.notEqual(elsewhere.id, a.id);
  } finally {
    await pool.end();
  }
});

test("the Visitor_Form's PersonWriter links the organisation and keeps one a found person holds", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const client = poolClient(pool);
    const writer = createPgPersonWriter(client);
    const by = { via: "visitor_form" as const, ctx: ctxOf(ws) };
    const email = (n: string) => `${n}.${ws.slice(0, 8)}@example.test`;

    const first = await writer.ensure(ws, { name: "Asha Visitor", organisation: "Rao Traders", phone: null, email: email("asha") }, by);
    const second = await writer.ensure(ws, { name: "Ravi Visitor", organisation: "  rao   TRADERS ", phone: "+919999901201", email: null }, by);
    assert.notEqual(first, second);
    const org = await orgOf(client, ws, first);
    assert.equal(org.name, "Rao Traders");
    assert.equal((await orgOf(client, ws, second)).id, org.id, "the visitor's organisation is set");
    assert.equal(await orgRows(client, ws, "rao traders"), 1);

    // Someone typing a known email never changes that person (CR-02 W3-C8, CR2-R34.1): the organisation they hold stays, and the
    // new person (a pending match for /review) carries the organisation typed now.
    const other = await writer.ensure(ws, { name: "Asha Visitor", organisation: "Other Company", phone: null, email: email("asha") }, by);
    assert.notEqual(other, first);
    assert.equal((await orgOf(client, ws, first)).id, org.id);
    assert.equal((await orgOf(client, ws, other)).name, "Other Company");

    // A known person with no organisation keeps none: the organisation given now goes with the new person.
    const bare = await writer.ensure(ws, { name: "Meera Visitor", organisation: null, phone: null, email: email("meera") }, by);
    assert.equal((await orgOf(client, ws, bare)).id, null);
    const later = await writer.ensure(ws, { name: "Meera Visitor", organisation: "RAO traders", phone: null, email: email("meera") }, by);
    assert.notEqual(later, bare);
    assert.equal((await orgOf(client, ws, bare)).id, null);
    assert.equal((await orgOf(client, ws, later)).id, org.id);
    assert.equal(await orgRows(client, ws, "rao traders"), 1);
  } finally {
    await pool.end();
  }
});

/** A card reader and gateway stand-in that read the card named by the photo's first byte. */
function cardJob(cards: Record<number, { name: string; organisation: string; email: string; phone: string }>) {
  const box = { x: 0, y: 0, width: 1, height: 0.25 };
  const regionsOf = (c: (typeof cards)[number]): CardRegion[] => [
    { id: "r0", text: c.name, box },
    { id: "r1", text: c.organisation, box },
    { id: "r2", text: c.email, box },
    { id: "r3", text: c.phone, box },
  ];
  const byText = new Map(Object.values(cards).map((c) => [c.name, c]));
  const reader: CardReader = {
    read: async (image) => {
      const c = cards[image[0]];
      return c ? { ok: true, regions: regionsOf(c), simulated: true, unreadable: false } : { ok: true, regions: [], simulated: true, unreadable: true };
    },
  };
  const run = async (purpose: string, input: { sources: { id: string; text: string }[] }): Promise<unknown> => {
    if (purpose !== "card_extract") throw new Error(`no ${purpose} in this test`);
    const c = byText.get(input.sources.find((s) => s.id === "r0")?.text ?? "");
    if (!c) return { fields: [], unreadable: true };
    const f = (name: string, value: string, region: string) => ({ name, value, region, confidence: 0.95 });
    return { fields: [f("name", c.name, "r0"), f("organisation", c.organisation, "r1"), f("email", c.email, "r2"), f("phone", c.phone, "r3")] };
  };
  return { reader, gateway: { run: run as unknown as Gateway["run"] } };
}

test("a captured card links its person's organisation, and the card confirm replaces it with the corrected one", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool);
    const client = poolClient(pool);
    const tag = ws.slice(0, 8);
    const cards = {
      1: { name: "Kiran Cardholder", organisation: "Dhruv Books", email: `kiran.${tag}@example.test`, phone: "+91 99999 01301" },
      // Misread on the card job: the member corrects it on the review screen.
      2: { name: "Lata Cardholder", organisation: "Dhruv Bks", email: `lata.${tag}@example.test`, phone: "+91 99999 01302" },
    };
    const { member, event } = await asRole(pool, "ap_app", ws, async (q) => ({
      member: (await q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'staff') RETURNING id", [ws])).rows[0].id as string,
      event: (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Book Expo', 'trade_show') RETURNING id", [ws])).rows[0].id as string,
    }));
    const capture = async (n: number): Promise<string> =>
      asRole(pool, "ap_app", ws, async (q) =>
        (await q(
          "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, image, image_type) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, now(), 'hot', 'not_asked', $5, 'png') RETURNING id",
          [ws, event, randomUUID().replace(/-/g, ""), member, Buffer.from([n, ...randomBytes(15)])],
        )).rows[0].id as string,
      );
    const ids = { kiran: await capture(1), lata: await capture(2) };
    const { reader, gateway } = cardJob(cards);
    const handle = captureHandlers({ client, gateway, masterKey: "test-master-key-for-organisations-01", reader, appBaseUrl: "http://localhost:3000" })[CAPTURE_QUEUE];
    for (const id of Object.values(ids)) {
      await callHandler(handle, { id: randomUUID(), workspaceId: ws, queue: CAPTURE_QUEUE, payload: { captureId: id, clockOffsetDays: 0 }, idempotencyKey: `${CAPTURE_QUEUE}:${id}`, attempts: 1, leaseToken: randomUUID() }, client);
    }
    const personOf = (id: string) =>
      withWorkspace(client, ws, async (tx) => String(((await tx.query("SELECT person_id FROM captures WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, id])) as { rows: Row[] }).rows[0].person_id));
    const kiran = await personOf(ids.kiran);
    const lata = await personOf(ids.lata);
    const books = await orgOf(client, ws, kiran);
    assert.equal(books.name, "Dhruv Books", "the card job sets the captured person's organisation");
    assert.equal((await orgOf(client, ws, lata)).name, "Dhruv Bks");

    // The member confirms Lata's card with the organisation corrected (spelled differently from Kiran's).
    const corrected = { name: "Lata Cardholder", organisation: "  dhruv   BOOKS ", email: cards[2].email, phone: cards[2].phone };
    assert.equal(await confirmCardReview(client, ctxOf(ws), ids.lata, member, corrected, ["organisation:0"]), "done");
    assert.equal((await orgOf(client, ws, lata)).id, books.id, "the confirmed organisation is the same row as Kiran's");
    assert.equal(await orgRows(client, ws, "dhruv books"), 1);

    // The confirm's audit row names the organisation by id, never by name.
    const audit = await withWorkspace(client, ws, async (tx) =>
      ((await tx.query("SELECT after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'capture.review_confirm' AND entity_id = $2", [ws, ids.lata])) as { rows: Row[] }).rows,
    );
    assert.equal(audit.length, 1);
    assert.equal((audit[0].after as Row).organisation_id, books.id);
    assert.ok(!JSON.stringify(audit).toLowerCase().includes("dhruv"));

    // The card job's person insert was audited once each, naming the capturing member and no personal value.
    const made = await withWorkspace(client, ws, async (tx) =>
      ((await tx.query("SELECT actor, entity_id, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'person.create_from_card' ORDER BY entity_id", [ws])) as { rows: Row[] }).rows,
    );
    assert.deepEqual(made.map((r) => [r.actor, r.entity_id]).sort(), [[member, kiran], [member, lata]].sort());
    assert.ok(!/Cardholder|example\.test|99999/.test(JSON.stringify(made)));
  } finally {
    await pool.end();
  }
});
