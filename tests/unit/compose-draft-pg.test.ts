// CR2-R9.1, CR2-R9.2, CR2-R9.4, CR2-P2, CR2-P7 (W1-B1, W1-B3) against a real Postgres with migration 0038:
//   - createPgComposer stores a waiting draft with its origin and campaign only when the gate allows, and nothing otherwise;
//   - composeDraft bound to a createPgTx composer joins the caller's workspace transaction, so a rollback undoes the draft;
//   - a hand-over leaves sent_confirmed_at empty; only "I sent it" (confirmSent) sets it, with the reminder Today reads, and a
//     later reply keeps it; the table refuses sent_confirmed_at before a hand-over and an unknown origin.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations applied, a role that may SET ROLE ap_app).
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool, type PgTx } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { createLedger } from "../../src/modules/consent/ledger/index.ts";
import { createReceiptSigner } from "../../src/modules/consent/receipt/index.ts";
import { createBasisRecorder } from "../../src/modules/consent/gate/basis.ts";
import { createConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createDraftService } from "../../src/modules/drafts/index.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { createPgComposer } from "../../src/modules/drafts/compose-pg.ts";
import { bindComposeDraft } from "../../src/modules/drafts/compose.ts";
import { composeDraft } from "../../src/modules/drafts/contracts.ts";
import { BLOCK_MESSAGES } from "../../src/modules/drafts/compose.ts";
import { createPgPersonDirectory } from "../../src/modules/identity/pg-store.ts";
import { createPgPersonWriter } from "../../src/views/public-store.ts";
import { confirmSent, loadOutcomeStates, recordOutcome } from "../../src/modules/outcomes/pg-store.ts";
import { SENT_REMINDER_REASON } from "../../src/modules/outcomes/index.ts";
import { createPgTodayStore } from "../../src/views/today-store.ts";
import { deskStatus } from "../../src/views/approval-outcomes.ts";
import { asRole, hasCode, newWorkspace, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";

const MASTER = "test-master-key-for-compose-0038";

interface Fixture {
  ws: string;
  tx: PgTx;
  ctx: { workspaceId: string; clockOffsetDays: number };
  member: string;
  personId: string;
  newPerson: (ticks: { purpose: "follow_up" | "marketing_email" | "event_updates"; channel: "email" | "whatsapp" }[]) => Promise<string>;
}

async function fixture(pool: Pool, name: string): Promise<Fixture> {
  const ws = await newWorkspace(pool, name);
  const tx = createPgTx(pool as unknown as PgPool);
  const ctx = { workspaceId: ws, clockOffsetDays: 0 };
  const consent = createPgConsentStore(tx.client);
  const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys: createKeyService(MASTER), signingKeyId: "k1" }), ledger: createLedger({ store: consent }), store: consent });
  const newPerson: Fixture["newPerson"] = async (ticks) => {
    const tag = randomUUID().slice(0, 8);
    // A phone of its own, so identity resolution never joins two fixture people.
    const phone = `+9199999${String(parseInt(tag.slice(0, 5), 16) % 100000).padStart(5, "0")}`;
    const v = { name: `Asha Composetest ${tag}`, organisation: `Rao Compose Traders ${tag}`, phone, email: `asha.${tag}@example.test` };
    return tx.runner.run(ws, async () => {
      const id = await createPgPersonWriter(tx.client).ensure(ws, v, { via: "visitor_form", ctx });
      if (ticks.length > 0) await recorder.recordSelfQr({ personId: id, noticeVersion: "v1", personal: { name: v.name, email: v.email, phone: v.phone }, ticks }, ctx);
      return id;
    });
  };
  const personId = await newPerson([{ purpose: "follow_up", channel: "email" }, { purpose: "follow_up", channel: "whatsapp" }, { purpose: "marketing_email", channel: "email" }]);
  const member = String((await asRole(pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'owner') RETURNING id", [ws]))).rows[0]?.id);
  return { ws, tx, ctx, member, personId, newPerson };
}

const rows = (f: Fixture, sql: string, params: unknown[]): Promise<Row[]> =>
  withWorkspace(f.tx.client, f.ws, async (q) => ((await q.query(sql, params)) as { rows: Row[] }).rows);

test("createPgComposer: a waiting draft with its origin and campaign when the gate allows, no row when it refuses (CR2-P2)", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool, "compose-pg");
    const compose = createPgComposer({ client: f.tx.client, appBaseUrl: "https://app.example.test", actor: f.member });
    const campaign = randomUUID();

    const ok = await compose({ personId: f.personId, purpose: "marketing_email", channel: "email", origin: "campaign", campaignId: campaign, subject: "New term kits", body: "Hello Asha, our new term kits are in." }, f.ctx);
    assert.equal(ok.ok, true);
    const stored = await rows(f, "SELECT status, origin, campaign_id, sent_confirmed_at, purpose FROM drafts WHERE workspace_id = $1::uuid AND person_id = $2::uuid", [f.ws, f.personId]);
    assert.deepEqual(stored, [{ status: "waiting", origin: "campaign", campaign_id: campaign, sent_confirmed_at: null, purpose: "marketing_email" }]);
    const audit = await rows(f, "SELECT actor, action, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'draft.create'", [f.ws]);
    assert.equal(audit.length, 1);
    assert.equal(audit[0]?.actor, f.member);
    assert.equal((audit[0]?.after as Row).origin, "campaign");

    // No basis for event updates: refused with its reason, and nothing is stored (no blocked row either).
    const refused = await compose({ personId: f.personId, purpose: "event_updates", channel: "email", origin: "manual", body: "Our stall is at Hall 2." }, f.ctx);
    assert.deepEqual(refused, { ok: false, blocked: { reason: "no_basis", message: BLOCK_MESSAGES.no_basis } });
    const noBasis = await f.newPerson([]);
    assert.equal((await compose({ personId: noBasis, purpose: "follow_up", channel: "whatsapp", origin: "expo", body: "Hello." }, f.ctx)).ok, false);
    assert.equal((await rows(f, "SELECT count(*)::int AS n FROM drafts WHERE workspace_id = $1::uuid", [f.ws]))[0]?.n, 1);

    // Their newest inbound message is a clear no: no draft of any purpose.
    await asRole(pool, "ap_app", f.ws, (q) =>
      q("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, 'email', 'inbound', now(), 'Not interested', true)", [f.ws, f.personId]),
    );
    const no = await compose({ personId: f.personId, purpose: "follow_up", channel: "email", origin: "manual", body: "Hello again." }, f.ctx);
    assert.equal(no.ok ? null : no.blocked.reason, "clear_no");
  } finally {
    await pool.end();
  }
});

test("composeDraft bound to a createPgTx composer joins the caller's transaction: a rollback leaves no draft", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool, "compose-bound");
    bindComposeDraft(createPgComposer({ client: f.tx.client, appBaseUrl: "https://app.example.test" }));
    await assert.rejects(
      f.tx.runner.run(f.ws, async () => {
        const r = await composeDraft({ personId: f.personId, purpose: "follow_up", channel: "whatsapp", origin: "visitor_qr", body: "Thank you for visiting." }, f.ctx);
        assert.equal(r.ok, true);
        throw new Error("the form failed after the draft");
      }),
      /failed after the draft/,
    );
    assert.equal((await rows(f, "SELECT count(*)::int AS n FROM drafts WHERE workspace_id = $1::uuid", [f.ws]))[0]?.n, 0);
    const kept = await composeDraft({ personId: f.personId, purpose: "follow_up", channel: "whatsapp", origin: "visitor_qr", body: "Thank you for visiting." }, f.ctx);
    assert.equal(kept.ok && kept.draft.origin, "visitor_qr");
  } finally {
    bindComposeDraft(null);
    await pool.end();
  }
});

test("CR2-P7: a hand-over is not sent; only I sent it sets sent_confirmed_at and the reminder, and a reply keeps it", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const f = await fixture(pool, "sent-confirmed");
    const consent = createPgConsentStore(f.tx.client);
    const drafts = createDraftService({
      actor: f.member,
      gate: createConsentGate({ store: consent }),
      store: createPgDraftStore(f.tx.client),
      people: createPgPersonDirectory(f.tx.client),
      consent,
      senderIdentity: async () => "Compose Test Business",
      receiptLink: async () => "https://example.test/c/r/compose",
    });
    const d = await drafts.create({ personId: f.personId, purpose: "follow_up", channel: "whatsapp", body: "Hello Asha, here is the price list.", origin: "expo" }, f.ctx);
    assert.ok((await drafts.approve(d.id, f.member, f.ctx)).ok);
    const h = await drafts.handOver(d.id, f.ctx);
    assert.ok(h.ok);
    assert.equal(h.ok && h.draft.status, "handed_over");

    const read = await createPgDraftStore(f.tx.client).get(f.ws, d.id);
    assert.equal(read?.sentConfirmedAt, null, "opened in WhatsApp, not sent");
    assert.equal(read?.origin, "expo");
    let state = (await loadOutcomeStates(f.tx.client, f.ws, [d.id])).get(d.id);
    assert.equal(state?.sentConfirmedAt, null);
    assert.equal(deskStatus("handed_over", state?.outcome ?? null, null, state?.sentConfirmedAt ?? null).detail, "not marked as sent");
    const today = createPgTodayStore(f.tx.client);
    const until = "2999-12-31";
    assert.ok(!(await today.remindersDue(f.ws, until)).some((r) => r.personId === f.personId), "no reminder from a hand-over alone");

    const sent = await confirmSent(f.tx.client, f.ctx, d.id, f.member);
    assert.equal(sent.ok, true);
    const after = await rows(f, "SELECT outcome, sent_confirmed_at, handed_over_at FROM drafts WHERE workspace_id = $1::uuid AND id = $2::uuid", [f.ws, d.id]);
    assert.equal(after[0]?.outcome, "sent");
    assert.ok(after[0]?.sent_confirmed_at instanceof Date);
    assert.ok((after[0]?.sent_confirmed_at as Date).getTime() >= (after[0]?.handed_over_at as Date).getTime());
    state = (await loadOutcomeStates(f.tx.client, f.ws, [d.id])).get(d.id);
    assert.equal(deskStatus("handed_over", state?.outcome ?? null, null, state?.sentConfirmedAt ?? null).badge, "outcome_sent");
    assert.deepEqual((await today.remindersDue(f.ws, until)).filter((r) => r.personId === f.personId).length, 1, "Today's reminder comes from I sent it");
    const reminder = await rows(f, "SELECT reason, status FROM next_actions WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND reason = $3", [f.ws, f.personId, SENT_REMINDER_REASON]);
    assert.deepEqual(reminder, [{ reason: SENT_REMINDER_REASON, status: "open" }]);

    // A second I sent it is refused and changes nothing; a reply replaces the Outcome and keeps the confirmation.
    assert.deepEqual(await confirmSent(f.tx.client, f.ctx, d.id, f.member), { ok: false, code: "already_recorded" });
    const replied = await recordOutcome(f.tx.client, f.ctx, d.id, "replied", { note: "Thank you, send the catalogue." }, f.member);
    assert.equal(replied.ok, true);
    const final = await rows(f, "SELECT outcome, sent_confirmed_at FROM drafts WHERE workspace_id = $1::uuid AND id = $2::uuid", [f.ws, d.id]);
    assert.equal(final[0]?.outcome, "replied");
    assert.deepEqual(final[0]?.sent_confirmed_at, after[0]?.sent_confirmed_at);

    // A reply recorded straight after a hand-over does not mark the draft as sent.
    const d2 = await drafts.create({ personId: f.personId, purpose: "follow_up", channel: "email", body: "Hello Asha, one more thing." }, f.ctx);
    assert.ok((await drafts.approve(d2.id, f.member, f.ctx)).ok);
    assert.ok((await drafts.handOver(d2.id, f.ctx)).ok);
    assert.equal((await recordOutcome(f.tx.client, f.ctx, d2.id, "clear_no", {}, f.member)).ok, true);
    assert.equal((await loadOutcomeStates(f.tx.client, f.ws, [d2.id])).get(d2.id)?.sentConfirmedAt, null);

    // I sent it on a draft that was never handed over is refused, and the table itself refuses the column there.
    const d3 = await drafts.create({ personId: f.personId, purpose: "follow_up", channel: "email", body: "Hello Asha." }, f.ctx);
    assert.deepEqual(await confirmSent(f.tx.client, f.ctx, d3.id, f.member), { ok: false, code: "not_handed_over" });
    await assert.rejects(
      asRole(pool, "ap_app", f.ws, (q) => q("UPDATE drafts SET sent_confirmed_at = now() WHERE workspace_id = $1::uuid AND id = $2::uuid", [f.ws, d3.id])),
      hasCode("23514"),
    );
    await assert.rejects(asRole(pool, "ap_app", f.ws, (q) => q("UPDATE drafts SET origin = 'spam' WHERE workspace_id = $1::uuid AND id = $2::uuid", [f.ws, d3.id])), hasCode("23514"));
  } finally {
    await pool.end();
  }
});
