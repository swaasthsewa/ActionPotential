// Postgres: WhatsApp group chats and multi-party mail (CR-02 W3-G7, decision D7): CR2-R44.1, CR2-R44.2, CR1-R50.9.
// A group import with the business's own number in Own_Identifiers (workspace_own_identifiers) and the Workspace's name in
// the chat makes one people row per chosen buyer, no consent receipt, and keeps each fact on its buyer's Source_Items; a mail
// thread with two outside senders makes two people, each with their own address, facts and email basis, and the business's
// own address is no person. Runs the real Postgres stores and the pipeline with the Simulator.
// SKIPPED unless AP_TEST_DATABASE_URL is set (every migration applied, a role that may SET ROLE ap_app).
// Synthetic names, example.com and the reserved +91 99999 0xxxx range.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgImportWriteStore } from "../../src/modules/imports/pg-store.ts";
import { answerMailbox, answerWhatsapp, questionView, startImport } from "../../src/modules/imports/index.ts";
import { SKIP_REASONS } from "../../src/modules/imports/conversation.ts";
import { createPipeline } from "../../src/modules/extract/pipeline/index.ts";
import { createGateway } from "../../src/platform/ai-gateway/index.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { loadAllPurposes } from "../../src/live-gateway.ts";
import { buildJobDeps } from "../../src/job-deps.ts";
import { createPgOwnWorkspaceStore } from "../../src/ops/own-workspace-pg.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const MASTER_KEY = ["test-master-key", "not-a-secret", "000000"].join("-");
const BUSINESS = "Sharma Office Supplies";
const BUYER_PHONE = "+91 99999 01111";
const OWN_PHONE = "\u202A+91 99999 00001\u202C";

const GROUP = [
  "13/03/2024, 10:00 - Ravi: Namaste everyone, the new catalogue is out",
  `13/03/2024, 10:02 - ${BUYER_PHONE}: We need 20 chairs for Sunrise School`,
  "13/03/2024, 10:03 - Kiran Saved: Price for 50 desks please",
  "13/03/2024, 10:04 - Dev: Thanks for sharing",
  `13/03/2024, 10:05 - ${OWN_PHONE}: Rs 40,000 for 20 chairs and Rs 90,000 for 50 desks`,
  "13/03/2024, 10:06 - Ravi: I will send the revised quote by Friday",
  "14/03/2024, 09:00 - Kiran Saved: Rs 85,000 for 50 desks works for us",
  `14/03/2024, 09:05 - ${BUYER_PHONE}: Okay, waiting`,
  `14/03/2024, 09:10 - ${BUSINESS}: Stock is ready in the store`,
].join("\n");

const mail = (h: Record<string, string>, body: string) =>
  ["From x@example.com Mon Mar 25 10:00:00 2024", ...Object.entries(h).map(([k, v]) => `${k}: ${v}`), "", body, ""].join("\n");

const THREAD = [
  mail({ From: "Asha Rao <asha@school.example.com>", To: "me@shop.example.com, kiran@school.example.com", Subject: "Desks and chairs", "Message-ID": "<pg1@x.example.com>", Date: "Mon, 18 Mar 2024 10:00:00 +0000" }, "We need 20 chairs. What is the price?"),
  mail({ From: "Kiran Rao <kiran@school.example.com>", To: "me@shop.example.com", Subject: "Re: Desks and chairs", "Message-ID": "<pg2@x.example.com>", "In-Reply-To": "<pg1@x.example.com>", References: "<pg1@x.example.com>", Date: "Mon, 18 Mar 2024 11:00:00 +0000" }, "We also need 50 desks for the library."),
  mail({ From: "Ravi <me@shop.example.com>", To: "asha@school.example.com", Subject: "Re: Desks and chairs", "Message-ID": "<pg3@x.example.com>", "In-Reply-To": "<pg2@x.example.com>", References: "<pg1@x.example.com> <pg2@x.example.com>", Date: "Tue, 19 Mar 2024 10:00:00 +0000" }, "Rs 40,000 for 20 chairs and Rs 90,000 for 50 desks."),
  mail({ From: "Office <office@shop.example.com>", To: "asha@school.example.com", Subject: "Re: Desks and chairs", "Message-ID": "<pg4@x.example.com>", "In-Reply-To": "<pg3@x.example.com>", References: "<pg3@x.example.com>", Date: "Tue, 19 Mar 2024 12:00:00 +0000" }, "Delivery takes one week from the order."),
  mail({ From: "Asha Rao <asha@school.example.com>", To: "me@shop.example.com", Subject: "Re: Desks and chairs", "Message-ID": "<pg5@x.example.com>", "In-Reply-To": "<pg4@x.example.com>", References: "<pg4@x.example.com>", Date: "Wed, 20 Mar 2024 10:00:00 +0000" }, "Rs 38,000 for the chairs would work for us."),
].join("\n");

async function setup(pool: Pool, name: string) {
  const client: TxClient = createPgTx(pool as unknown as PgPool).client;
  const gateway = createGateway({
    text: new SimulatorText(),
    purposes: await loadAllPurposes("prompts"),
    budget: { reserve: async () => true, adjust: async () => {} },
    dailyTokenBudget: 1e12,
    record: async () => {},
    clockMs: () => performance.now(),
  });
  const pipeline = createPipeline(buildJobDeps({ client, storage: () => undefined, gateway, masterKey: MASTER_KEY }).pipeline);
  const ws = await newWorkspace(pool, name);
  const q = <T>(fn: (q: Parameters<Parameters<typeof asRole>[3]>[0]) => Promise<T>) => asRole(pool, "ap_app", ws, fn);
  const member = String((await q((x) => x("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws]))).rows[0]?.id);
  const ownStore = createPgOwnWorkspaceStore(client);
  const run = async (id: string) => {
    const ctx = { workspaceId: ws, clockOffsetDays: 0 };
    await pipeline.extract(id, ctx);
    await pipeline.resolve(ctx);
    await pipeline.finishImport(id, ctx);
  };
  return { client, store: createPgImportWriteStore(client), ws, q, member, ownStore, run };
}

/** Each fact of the import with the people holding its Source_Item (by their interactions on it). */
const FACT_OWNERS_SQL =
  "SELECT DISTINCT f.kind, f.value #>> '{}' AS value, p.display_name FROM facts f " +
  "JOIN source_items s ON s.workspace_id = f.workspace_id AND replace(s.id::text, '-', '') = f.source_ref " +
  "JOIN interactions i ON i.workspace_id = s.workspace_id AND i.source_item_id = s.id AND i.direction <> 'mention' " +
  "JOIN people p ON p.id = i.person_id WHERE f.workspace_id = $1::uuid AND f.import_ref = $2 AND f.kind = $3 ORDER BY 2, 3";

test("a group chat makes one person per chosen buyer, no basis, each fact on its buyer; own number and name never offered", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const t = await setup(pool, BUSINESS);
    assert.equal((await t.ownStore.addOwn(t.ws, t.member, "phone", "+919999900001")).ok, true);
    const own = await t.ownStore.ownIdentifiers(t.ws);
    const s = await startImport(t.store, t.ws, t.member, "whatsapp", new TextEncoder().encode(GROUP));
    assert.ok(s.ok);
    const id = s.ok ? s.id : "";

    // The question as the page shows it: the Workspace's name comes from the row, the number from Own_Identifiers.
    const row = await t.store.get(t.ws, id);
    assert.equal(row?.businessName, BUSINESS);
    const view = row ? questionView(row, undefined, own) : null;
    assert.ok(view?.source === "whatsapp" && view.flow.step === "group_buyers");
    if (view?.source === "whatsapp" && view.flow.step === "group_buyers") {
      assert.deepEqual(view.flow.candidates.map((c) => c.name), ["Ravi", BUYER_PHONE, "Kiran Saved", "Dev"]);
      assert.equal(view.flow.ownLeftOut, 2);
    }

    // The business's number and name ticked anyway are dropped; Dev is not chosen.
    assert.deepEqual(await answerWhatsapp(t.store, t.ws, id, t.member, { me: "Ravi", buyers: [BUYER_PHONE, "Kiran Saved", OWN_PHONE, BUSINESS] }, own), { ok: true, status: "processing" });
    const items = (await t.q((x) => x("SELECT author_label FROM source_items WHERE workspace_id = $1::uuid AND import_id = $2::uuid AND kind = 'chat_window' ORDER BY author_label", [t.ws, id]))).rows;
    assert.deepEqual(items.map((r) => r.author_label), [BUYER_PHONE, "Kiran Saved"]);
    await t.run(id);

    const people = (await t.q((x) => x("SELECT id, display_name FROM people WHERE workspace_id = $1::uuid ORDER BY display_name", [t.ws]))).rows;
    assert.deepEqual(people.map((p) => p.display_name), [BUYER_PHONE, "Kiran Saved"]);
    const phones = (await t.q((x) => x("SELECT i.value_normalised, p.display_name FROM identities i JOIN people p ON p.id = i.person_id WHERE i.workspace_id = $1::uuid AND i.kind = 'phone'", [t.ws]))).rows;
    assert.deepEqual(phones, [{ value_normalised: "+919999901111", display_name: BUYER_PHONE }], "the saved-name buyer has no number; the business's number is nobody's");

    const prices = (await t.q((x) => x(FACT_OWNERS_SQL, [t.ws, id, "price"]))).rows;
    assert.deepEqual(prices, [{ kind: "price", value: "Rs 85,000 for 50 desks", display_name: "Kiran Saved" }]);
    const quotes = (await t.q((x) => x("SELECT quote FROM facts WHERE workspace_id = $1::uuid AND import_ref = $2", [t.ws, id]))).rows.map((r) => String(r.quote));
    assert.ok(!quotes.some((qt) => /Dev:|Rs 40,000|Stock is ready/.test(qt)), "nothing is read from people not chosen or from the business");

    assert.equal((await t.q((x) => x("SELECT count(*)::int AS n FROM consent_receipts WHERE workspace_id = $1::uuid", [t.ws]))).rows[0]?.n, 0);
    const done = (await t.q((x) => x("SELECT status, counts FROM imports WHERE id = $1::uuid", [id]))).rows[0];
    assert.equal(done?.status, "done");
    const counts = done?.counts as { group: unknown; basis: { recorded: number; skipped: Record<string, number> } };
    assert.deepEqual(counts.group, { participants: 6, buyers: 2, ownLeftOut: 2 });
    assert.deepEqual(counts.basis.skipped, { [SKIP_REASONS.group]: 2 });
    assert.equal(counts.basis.recorded, 0);
    const perPerson = (await t.q((x) => x("SELECT p.display_name, count(*)::int AS n FROM interactions i JOIN people p ON p.id = i.person_id WHERE i.workspace_id = $1::uuid GROUP BY 1 ORDER BY 1", [t.ws]))).rows;
    assert.deepEqual(perPerson, [{ display_name: BUYER_PHONE, n: 4 }, { display_name: "Kiran Saved", n: 4 }]);
  } finally {
    await pool.end();
  }
});

test("a multi-party mail thread gives each sender their own person, facts and email basis; own addresses are no person", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const t = await setup(pool, "pg-import-multi-party");
    assert.equal((await t.ownStore.addOwn(t.ws, t.member, "email", "office@shop.example.com")).ok, true);
    const own = await t.ownStore.ownIdentifiers(t.ws);
    const s = await startImport(t.store, t.ws, t.member, "mbox", new TextEncoder().encode(THREAD));
    assert.ok(s.ok);
    const id = s.ok ? s.id : "";
    assert.deepEqual(await answerMailbox(t.store, t.ws, id, t.member, ["me@shop.example.com"], own), { ok: true, status: "processing" });
    const items = (await t.q((x) => x("SELECT author_label, text FROM source_items WHERE workspace_id = $1::uuid AND import_id = $2::uuid AND kind = 'mail_thread' ORDER BY author_label", [t.ws, id]))).rows;
    assert.deepEqual(items.map((r) => r.author_label), ["asha@school.example.com", "kiran@school.example.com"]);
    for (const it of items) assert.doesNotMatch(String(it.text), /office@shop\.example\.com/, "the business's own mail is the user's (From: You)");
    await t.run(id);

    const people = (await t.q((x) => x("SELECT p.display_name, i.value_normalised FROM people p JOIN identities i ON i.person_id = p.id AND i.kind = 'email' WHERE p.workspace_id = $1::uuid ORDER BY 2", [t.ws]))).rows;
    assert.deepEqual(people, [
      { display_name: "Asha Rao", value_normalised: "asha@school.example.com" },
      { display_name: "Kiran Rao", value_normalised: "kiran@school.example.com" },
    ]);
    const shop = (await t.q((x) => x("SELECT count(*)::int AS n FROM identities WHERE workspace_id = $1::uuid AND value_normalised LIKE '%@shop.example.com'", [t.ws]))).rows[0]?.n;
    assert.equal(shop, 0);
    const needs = (await t.q((x) => x(FACT_OWNERS_SQL, [t.ws, id, "need"]))).rows.map((r) => [String(r.value), String(r.display_name)]).sort((a, b) => (a[1]! < b[1]! ? -1 : 1));
    assert.deepEqual(needs, [["We need 20 chairs", "Asha Rao"], ["need 50 desks for the library", "Kiran Rao"]]);
    const receipts = (await t.q((x) => x("SELECT r.channel, r.method, p.display_name FROM consent_receipts r JOIN people p ON p.id = r.person_id WHERE r.workspace_id = $1::uuid ORDER BY 3", [t.ws]))).rows;
    assert.deepEqual(receipts, [
      { channel: "email", method: "import_existing_conversation", display_name: "Asha Rao" },
      { channel: "email", method: "import_existing_conversation", display_name: "Kiran Rao" },
    ]);
    const counts = (await t.q((x) => x("SELECT counts FROM imports WHERE id = $1::uuid", [id]))).rows[0]?.counts as { multiParty: number; threads: number };
    assert.equal(counts.multiParty, 1);
    assert.equal(counts.threads, 1);
  } finally {
    await pool.end();
  }
});
