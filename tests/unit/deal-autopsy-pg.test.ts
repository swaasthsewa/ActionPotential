// CR1-R36, CR1-R37.1 to CR1-R37.3 (CR-S07), CR1-R38.2 against a real Postgres (CR-01 tasks 28.1 to 28.4 and 29.1):
//   - loadAutopsyData lists only active adults as revival cards, with their interactions, quote, why-now facts, thread, basis
//     and newest draft; withdrawn and minor people with a stalled deal are protected, with their reasons;
//   - createPgReviveReads finds the same chips and the thread that the page shows;
//   - the DraftService stores a draft's sources in evidence_refs and re-checks numbers on Save and Approve, so an edit cannot
//     get an ungrounded number approved; the desk's check route reads the same stored sources;
//   - in the owner's Demo_Copy, Kabir is the one card with a fact chip preselected and Ananya is protected by name.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied). DATA LEFT BEHIND: workspaces and people (append-only tables).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { createDraftService, UNGROUNDED_REASON } from "../../src/modules/drafts/index.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { createPgPersonDirectory } from "../../src/modules/identity/pg-store.ts";
import { REVIVE_REFUSALS } from "../../src/modules/revival/checks.ts";
import { createPgReviveReads, loadAutopsyData } from "../../src/views/revival-store.ts";
import { dealAutopsyPageView, MINOR_REASON } from "../../src/views/deal-autopsy.ts";
import { PROTECTED_TITLE } from "../../src/views/pipeline-board.ts";
import { approvalAction } from "../../src/views/approvals.ts";
import { draftCheckAction } from "../../src/views/draft-number-check.ts";
import { signInAsPersona } from "../../src/modules/demo/index.ts";
import { createPgDemoStore } from "../../src/modules/demo/pg-store.ts";
import { isRevivable } from "../../src/views/revival.ts";
import { asRole, newWorkspace, openPool, skip, type Pool } from "./pg-helpers.ts";

const poolClient = (pool: Pool): TxClient => createPgTx(pool as unknown as PgPool).client;
let seq = 0;

type Q = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

/** A follow_up receipt on the channel with its granted event, and a withdrawn event `withdrawnDaysAgo` days ago when given. */
async function receipt(q: Q, ws: string, personId: string, channel: "whatsapp" | "email", withdrawnDaysAgo?: number): Promise<void> {
  const id = randomUUID();
  await q(
    "INSERT INTO consent_receipts (id, workspace_id, person_id, purpose, channel, basis, method, notice_version, captured_at, field_hashes, payload_digest, key_id, signature) " +
      "VALUES ($1::uuid, $2::uuid, $3::uuid, 'follow_up', $4, 'consent', 'import_existing_conversation', 'v1', now() - interval '200 days', '{}'::jsonb, '\\x00'::bytea, 'k1', '\\x00'::bytea)",
    [id, ws, personId, channel],
  );
  await q("INSERT INTO consent_events (workspace_id, receipt_id, seq, kind, at, actor, payload_digest, hash) VALUES ($1::uuid, $2::uuid, $3, 'granted', now() - interval '200 days', 'staff', '\\x00'::bytea, '\\x01'::bytea)", [ws, id, ++seq]);
  if (withdrawnDaysAgo !== undefined) {
    await q(
      "INSERT INTO consent_events (workspace_id, receipt_id, seq, kind, at, actor, payload_digest, hash) VALUES ($1::uuid, $2::uuid, $3, 'withdrawn', now() - $4::interval, $5, '\\x00'::bytea, '\\x02'::bytea)",
      [ws, id, ++seq, `${withdrawnDaysAgo} days`, `person:${personId}`],
    );
  }
}

const interaction = (q: Q, ws: string, personId: string, daysAgo: number, direction: string, channel: string, summary: string, sourceItem: string | null = null, clearNo: boolean | null = null) =>
  q(
    "INSERT INTO interactions (id, workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, now() - $7::interval, $8, $9) RETURNING id",
    [randomUUID(), ws, personId, sourceItem, channel, direction, `${daysAgo} days`, summary, clearNo],
  ).then((r) => String(r.rows[0].id));

const deal = (q: Q, ws: string, personId: string, daysAgo: number, valueMinor: number, stage = "negotiating") =>
  q(
    "INSERT INTO opportunities (id, workspace_id, person_id, stage, value_minor, last_activity_at, stall_reason, stall_reason_simulated) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, now() - $6::interval, 'went_quiet_after_price', true) RETURNING id",
    [randomUUID(), ws, personId, stage, valueMinor, `${daysAgo} days`],
  ).then((r) => String(r.rows[0].id));

const newPerson = (q: Q, ws: string, name: string, over: { status?: string; minor?: boolean; organisationId?: string | null } = {}) =>
  q("INSERT INTO people (id, workspace_id, display_name, status, minor_flag, organisation_id) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid) RETURNING id", [
    randomUUID(),
    ws,
    name,
    over.status ?? "active",
    over.minor === true,
    over.organisationId ?? null,
  ]).then((r) => String(r.rows[0].id));

test("the Deal_Autopsy on Postgres: active adults only, their records and chips, and the protected list (CR1-R37.3)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool, "deal-autopsy");
    const client = poolClient(pool);
    const ids = await asRole(pool, "ap_app", ws, async (q) => {
      const org = String((await q("INSERT INTO organisations (workspace_id, name) VALUES ($1::uuid, 'Mehta Stationers') RETURNING id", [ws])).rows[0].id);
      const kabir = await newPerson(q, ws, "Kabir Mehta", { organisationId: org });
      await receipt(q, ws, kabir, "whatsapp");
      await receipt(q, ws, kabir, "email");
      const thread = String(
        (
          await q(
            "INSERT INTO source_items (workspace_id, kind, occurred_at, author_label, text) VALUES ($1::uuid, 'mail_thread', now() - interval '250 days', 'kabir@mehta-stationers.example.com', $2) RETURNING id",
            [ws, "From: Kabir Mehta <kabir@mehta-stationers.example.com>\nDate: Mon, 1 Apr 2026 10:00:00 +0530\nSubject: Re: Catalogue for the new term\n\nWe need 40 desks for the new branch."],
          )
        ).rows[0].id,
      );
      await interaction(q, ws, kabir, 240, "inbound", "email", "Asked for notebooks and art kits for 12 branches", thread, false);
      await interaction(q, ws, kabir, 228, "outbound", "meeting", "Met at their office to go through the order");
      const quoted = await interaction(q, ws, kabir, 156, "outbound", "email", "Quoted Rs 2,00,000 for the full order");
      await interaction(q, ws, kabir, 120, "inbound", "whatsapp", "Said they will review the quote with their partner", null, false);
      await q(
        "INSERT INTO facts (workspace_id, person_id, kind, value, quote, status) VALUES ($1::uuid, $2::uuid, 'promise_due', to_jsonb(to_char(now() - interval '9 days', 'YYYY-MM-DD')), 'I will send the revised quote by Friday', 'proposed')",
        [ws, kabir],
      );
      await q("INSERT INTO facts (workspace_id, kind, value, quote, source_ref, confidence_label, status) VALUES ($1::uuid, 'need', to_jsonb('need 40 desks'::text), 'We need 40 desks for the new branch.', $2, 'medium', 'proposed')", [
        ws,
        thread.replace(/-/g, ""),
      ]);
      // A rejected fact is never a chip.
      await q("INSERT INTO facts (workspace_id, person_id, kind, value, quote, status) VALUES ($1::uuid, $2::uuid, 'price', to_jsonb('Rs 9,999'::text), 'Rs 9,999 for one set', 'rejected')", [ws, kabir]);
      const kabirDeal = await deal(q, ws, kabir, 120, 20_000_000);

      const ananya = await newPerson(q, ws, "Ananya Rao", { status: "withdrawn" });
      await receipt(q, ws, ananya, "email", 14);
      await interaction(q, ws, ananya, 86, "inbound", "email", "Said the trustees will look at the quote", null, false);
      await deal(q, ws, ananya, 86, 6_500_000, "quoted");

      const minor = await newPerson(q, ws, "Aarav Patel", { minor: true });
      await interaction(q, ws, minor, 70, "inbound", "whatsapp", "Asked about the art kits", null, false);
      await deal(q, ws, minor, 70, 100_000, "quoted");

      // Active and not stalled: neither a card nor protected.
      const fresh = await newPerson(q, ws, "Meera Kapoor");
      await interaction(q, ws, fresh, 5, "inbound", "email", "Asked for the price list", null, false);
      await deal(q, ws, fresh, 5, 50_000, "quoted");
      return { kabir, kabirDeal, quoted, ananya, minor };
    });

    const data = await loadAutopsyData(client, ws);
    const demo = dealAutopsyPageView({ ok: true, data }, { role: "owner", demo: true, lens: "sales" });
    assert.deepEqual(demo.cards.map((c) => c.personId), [ids.kabir], "only the active adult's stalled deal is a card");
    const card = demo.cards[0];
    assert.equal(card.heading, "Kabir Mehta · Mehta Stationers");
    assert.equal(card.quotedPill, "Quoted ₹2,00,000");
    assert.match(card.scorePill, /^Score \d+ · 120 days quiet$/);
    assert.equal(card.findingSimulated, true);
    assert.equal(card.seismograph.spikes.length, 4);
    assert.equal(card.seismograph.quote?.x, card.seismograph.spikes.find((s) => s.id === ids.quoted)?.x, "the marker is at the quote's interaction");
    assert.match(card.seismograph.label, /^Activity from .+ to .+, then 120 days with no reply\. Quoted ₹2,00,000 on /);
    assert.deepEqual(
      card.form.chips.map((c) => [c.label, c.preselected]),
      [
        ["The revised quote you promised is ready", true],
        ["An updated quote is ready", false],
        ["Updated details for 40 desks", false],
        ["Before the financial-year budget closes in March", false],
        ["A dispatch slot is open this week", false],
      ],
    );
    assert.equal(card.form.channels[1].label, "Email (re: Catalogue for the new term)");
    assert.deepEqual(card.form.preflight.whatsapp.items.map((i) => i.state), ["pass", "pass", "pass", "pass", "pending", "pending"]);
    assert.equal(card.basisPill.text, "Basis: valid");

    assert.equal(demo.protected.summary, "2 stalled contacts stopped by the Consent Gate");
    assert.deepEqual(
      demo.protected.people.map((p) => [p.title, p.reason]),
      [
        ["Aarav Patel", MINOR_REASON],
        ["Ananya Rao", "Withdrew their consent on the receipt link 14 days ago."],
      ],
    );
    const real = dealAutopsyPageView({ ok: true, data }, { role: "owner", demo: false, lens: "sales" });
    assert.ok(real.protected.people.every((p) => p.title === PROTECTED_TITLE), "a real workspace shows the count and reasons only");
    const ownerAudit = dealAutopsyPageView({ ok: true, data }, { role: "owner", demo: false, lens: "audit" });
    assert.deepEqual(ownerAudit.protected.people.map((p) => p.title), ["Aarav Patel", "Ananya Rao"]);
    assert.ok(ownerAudit.cards[0].audit?.checks.some((c) => c.acIds.includes("AC-P10")));
    assert.equal(ownerAudit.cards[0].audit?.interactionDates.length, 4);
    assert.match(ownerAudit.cards[0].audit?.basisMethods[0].methods ?? "", /imported earlier conversation/);

    // Revive finds the same chips and the thread that the page shows (createPgReviveReads, as src/web-data.ts wires it).
    const reads = createPgReviveReads(client);
    const opp = await reads.loadOpportunity(ws, ids.kabirDeal);
    assert.ok(opp && reads.whyNow && reads.thread);
    const chips = await reads.whyNow(ws, opp, new Date());
    assert.deepEqual(chips.map((c) => c.id), card.form.chips.map((c) => c.id));
    assert.equal((await reads.thread(ws, ids.kabir))?.subject, "Catalogue for the new term");

    // After a revival draft, the strip shows the cooldown and runs the last two checks on the stored draft.
    await asRole(pool, "ap_app", ws, (q) =>
      q("INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, evidence_refs, status) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'follow_up', $3, $4::jsonb, 'waiting')", [
        ws,
        ids.kabir,
        "Hello, I have an updated quote for you, following the ₹2,00,000 one.\n\n---\nTo stop further messages, open your receipt and withdraw: https://example.test/c/r/x1",
        JSON.stringify({ refs: ["fact:quote:x"], subject: null, sources: [{ id: "fact:quote:x", text: "Quoted Rs 2,00,000 for the full order" }] }),
      ]),
    );
    const after = dealAutopsyPageView({ ok: true, data: await loadAutopsyData(client, ws) }, { role: "owner", demo: true, lens: "sales" }).cards[0].form.preflight.whatsapp;
    assert.deepEqual(after.items.map((i) => i.state), ["pass", "pass", "pass", "fail", "pass", "pass"]);
    assert.equal(after.firstFailure, REVIVE_REFUSALS.cooldown);
  } finally {
    await pool.end();
  }
});

test("approve after an edit on Postgres: sources ride in evidence_refs, and Save and Approve re-check the numbers (CR1-R38.2)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const ws = await newWorkspace(pool, "draft-numbers");
    const tx = createPgTx(pool as unknown as PgPool);
    const ctx = { workspaceId: ws, clockOffsetDays: 0 };
    const { personId, member, legacy } = await asRole(pool, "ap_app", ws, async (q) => {
      const p = await newPerson(q, ws, "Kabir Mehta");
      await receipt(q, ws, p, "whatsapp");
      const m = String((await q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws])).rows[0].id);
      // A draft stored before sources were kept, with a number in it.
      const l = String((await q("INSERT INTO drafts (workspace_id, person_id, channel, purpose, body, status) VALUES ($1::uuid, $2::uuid, 'whatsapp', 'follow_up', 'Our price is 4500.', 'waiting') RETURNING id", [ws, p])).rows[0].id);
      return { personId: p, member: m, legacy: l };
    });
    const consent = createPgConsentStore(tx.client);
    const store = createPgDraftStore(tx.client);
    const service = createDraftService({
      actor: member,
      gate: createConsentGate({ store: consent }),
      store,
      people: createPgPersonDirectory(tx.client),
      consent,
      senderIdentity: async () => "Sharma Educational Supplies",
      receiptLink: async () => "https://example.test/c/r/tok123",
    });
    const sources = [{ id: "fact:quote:i3", text: "Quoted Rs 2,00,000 for the full order" }, { id: "context:now", text: "99999" }];
    const d = await service.create({ personId, purpose: "follow_up", channel: "whatsapp", body: "I have an updated quote for you, following the ₹2,00,000 one.", sources, simulated: true }, ctx);
    assert.equal(d.status, "waiting");
    const row = await asRole(pool, "ap_app", ws, (q) => q("SELECT evidence_refs FROM drafts WHERE id = $1::uuid", [d.id]));
    assert.deepEqual((row.rows[0].evidence_refs as { sources: unknown }).sources, [sources[0]], "only evidence sources are stored");
    assert.deepEqual((await store.get(ws, d.id))?.sources, [sources[0]]);

    // The desk's live check reads the same stored sources.
    const check = await draftCheckAction({ workspaceId: ws, loadDraft: (w, id) => store.get(w, id) }, { draftId: d.id, body: "Following the ₹2,00,000 quote, 99999 units." });
    assert.deepEqual([check.status, check.body.ok, "missing" in check.body ? check.body.missing : null], [200, false, ["99999"]]);

    // A browser without script: Save with an ungrounded number is refused and nothing changes.
    const deps = { service, ctx, memberId: member };
    assert.equal((await approvalAction(deps, { action: "edit", draftId: d.id, body: "Only 99999 left at ₹2,00,000." })).location, "/approvals?error=ungrounded");
    assert.equal((await store.get(ws, d.id))?.body, d.body);
    // A grounded edit saves, and Approve then goes through.
    assert.equal((await approvalAction(deps, { action: "edit", draftId: d.id, body: "Still ₹2,00,000 for the full order. Shall we talk?" })).location, "/approvals");
    assert.equal((await approvalAction(deps, { action: "approve", draftId: d.id })).location, "/approvals");
    assert.equal((await store.get(ws, d.id))?.status, "approved");

    // The stored legacy text is ungrounded: Approve is refused and the draft stays waiting until the number is removed.
    const refused = await service.approve(legacy, member, ctx);
    assert.ok(!refused.ok && refused.reason === UNGROUNDED_REASON);
    assert.equal((await store.get(ws, legacy))?.status, "waiting");
  } finally {
    await pool.end();
  }
});

// ---- The owner's Demo_Copy, written as the demo route writes it (the story tests/e2e/deal-autopsy.spec.ts walks) ----

const MASTER = "test-master-key-not-a-secret-0123456789";
const asLogin = (pool: Pool): Pick<TxClient, "query"> => ({ query: (sql, params) => asRole(pool, "ap_web_login", null, (q) => q(sql, params as unknown[])) as never });

test("in the owner's Demo_Copy, Kabir is the one autopsy card with a fact chip preselected, and Ananya is protected by name", { skip }, async () => {
  const app = await openPool("ap_app");
  try {
    const client = poolClient(app);
    const s = await signInAsPersona(createPgDemoStore(client, asLogin(app), { masterKey: MASTER }), "owner", { masterKey: MASTER });
    const ws = s.plan.workspace.id;
    const data = await loadAutopsyData(client, ws);
    const view = dealAutopsyPageView({ ok: true, data }, { role: "owner", demo: true, lens: "sales" });
    assert.deepEqual(view.cards.map((c) => c.heading), ["Kabir Mehta · Mehta Stationers"]);
    const kabir = view.cards[0];
    assert.equal(kabir.scorePill, "Score 82 · 120 days quiet");
    assert.equal(kabir.quotedPill, "Quoted ₹2,00,000");
    assert.equal(kabir.finding, "They went quiet after the price");
    assert.equal(kabir.summary, "Went quiet after the price, 4 months ago, score 82.");
    assert.match(kabir.seismograph.label, /, then 120 days with no reply\. Quoted ₹2,00,000 on /);
    assert.ok(kabir.seismograph.quote, "the quote marker is drawn");
    // The quote line is kept as a mail thread source item with its price Fact (parked item C 21.1), so email replies on it.
    assert.equal(kabir.form.channels.find((c) => c.value === "email")?.label, "Email (re: Catalogue for the new term)");
    const pre = kabir.form.chips.filter((c) => c.preselected);
    assert.equal(pre.length, 1);
    assert.equal(pre[0].fact, true, "the preselected chip is a fact chip");
    assert.ok(kabir.form.chips.filter((c) => !c.fact).every((c) => !c.preselected));
    assert.equal(kabir.form.preflight.whatsapp.blocked, false, "the seeded WhatsApp basis lets the draft through");
    assert.equal(kabir.form.preflight.whatsapp.items.length, 6);
    assert.ok(view.protected.people.some((p) => p.title === "Ananya Rao · Lotus Public Trust" && /^Withdrew their consent on the receipt link \d+ days? ago\.$|^Withdrew their consent on the receipt link today\.$/.test(p.reason)), JSON.stringify(view.protected.people));
    const ananya = Object.values(data.people).find((p) => p.name === "Ananya Rao");
    assert.ok(ananya && !isRevivable(ananya), "Ananya is withdrawn, so she is never a revival candidate");
  } finally {
    await app.end();
  }
});
