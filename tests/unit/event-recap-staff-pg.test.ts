// The event recap's staff attribution and quoted pipeline against a real Postgres (CR-02 W2-E8; CR2-R24.1). SKIPPED unless
// AP_TEST_DATABASE_URL is set. loadStaffRecap in src/views/event-recap-store.ts, run as ap_app (forced RLS): captures per
// member (Expo Mode only, not card batches), the consent rate of adult captures, minors with a guardian request counted on
// their own, approved drafts linked to each member's captures (made after the capture, approved or handed over, never a
// waiting one), member emails through member_emails() (a removed member has none), and the quoted pipeline of the people
// captured here with a price Fact quoting the amount. Another workspace reads nothing. Also: the booth recap's cards count
// leaves card batches out. Synthetic data only. DATA LEFT BEHIND: append-only tables keep workspaces. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { loadEventRecap, loadStaffRecap } from "../../src/views/event-recap-store.ts";
import { staffRecapView } from "../../src/views/event-recap.ts";
import { batchEstimate, estimateBasis } from "../../src/modules/cards/batch.ts";
import { confirmCardBatch, createCardBatch } from "../../src/modules/cards/batch-pg.ts";
import { openPool, skip, type Pool } from "./pg-helpers.ts";
import { openAppPool, trustServices } from "./trust-pg-fixtures.ts";

const KEY_ID = "k1";

interface Fixture {
  ws: string;
  ev: string;
  owner: string;
  staff: string;
  removed: string;
  ownerEmail: string;
  staffEmail: string;
}

async function fixture(client: TxClient, admin: Pool): Promise<Fixture> {
  const ws = randomUUID();
  const [owner, staff, removed] = [randomUUID(), randomUUID(), randomUUID()];
  const [uOwner, uStaff, uRemoved] = [randomUUID(), randomUUID(), randomUUID()];
  const tag = randomUUID().slice(0, 8);
  const ownerEmail = `owner-${tag}@example.com`;
  const staffEmail = `staff-${tag}@example.com`;
  const ev = randomUUID();
  await withWorkspace(client, ws, async (tx) => {
    await tx.query("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, 'Staff recap test', $2)", [ws, KEY_ID]);
  });
  // Users are platform rows (no workspace RLS): made by the test's own superuser connection, as sign-up would.
  await admin.query("INSERT INTO users (id, email, password_hash, home_workspace_id) VALUES ($1::uuid, $2, '!', $4::uuid), ($3::uuid, $5, '!', $4::uuid), ($6::uuid, $7, '!', $4::uuid)", [
    uOwner,
    ownerEmail,
    uStaff,
    ws,
    staffEmail,
    uRemoved,
    `gone-${tag}@example.com`,
  ]);
  await withWorkspace(client, ws, async (tx) => {
    await tx.query("INSERT INTO members (id, workspace_id, user_id, role) VALUES ($1::uuid, $4::uuid, $5::uuid, 'owner'), ($2::uuid, $4::uuid, $6::uuid, 'staff'), ($3::uuid, $4::uuid, $7::uuid, 'staff')", [
      owner,
      staff,
      removed,
      ws,
      uOwner,
      uStaff,
      uRemoved,
    ]);
    await tx.query("INSERT INTO events (id, workspace_id, name, kind, notice_version) VALUES ($1::uuid, $2::uuid, 'Staff recap expo', 'college_fair', 'v1')", [ev, ws]);
  });
  return { ws, ev, owner, staff, removed, ownerEmail, staffEmail };
}

async function person(tx: TxClient, ws: string, name: string): Promise<string> {
  const id = randomUUID();
  await tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3)", [id, ws, name]);
  return id;
}

async function capture(tx: TxClient, f: Fixture, by: string, agreement: string, personId: string | null, opts: { adult?: boolean; guardian?: string; batch?: string } = {}): Promise<void> {
  await tx.query(
    "INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, person_id, adult, guardian_contact, batch_id, status) " +
      "VALUES ($1::uuid, $2::uuid, $3, $4::uuid, now() - interval '1 hour', 'hot', $5, $6::uuid, $7, $8, $9::uuid, 'done')",
    [f.ws, f.ev, `t-${randomUUID().slice(0, 12)}`, by, agreement, personId, opts.adult ?? true, opts.guardian ?? null, opts.batch ?? null],
  );
}

async function draft(tx: TxClient, ws: string, personId: string, status: string, approvedBy: string | null, createdSql = "now()"): Promise<string> {
  const id = randomUUID();
  await tx.query(
    `INSERT INTO drafts (id, workspace_id, created_at, person_id, channel, purpose, body, status, approved_by) VALUES ($1::uuid, $2::uuid, ${createdSql}, $3::uuid, 'email', 'follow_up', 'Hello', $4, $5::uuid)`,
    [id, ws, personId, status, approvedBy],
  );
  return id;
}

test("CR2-R24.1: per member captures, consent rate, minors with guardian requests, drafts approved, and the quoted pipeline", { skip }, async () => {
  const app = await openAppPool();
  const admin = await openPool();
  try {
    const s = trustServices(app);
    const f = await fixture(s.client, admin);
    await withWorkspace(s.client, f.ws, async (tx) => {
      const kavya = await person(tx, f.ws, "Kavya Reddy");
      const arjun = await person(tx, f.ws, "Arjun Nair");
      const minor = await person(tx, f.ws, "Aarav Patel");
      const owned = await person(tx, f.ws, "Farah Khan");
      // Staff: two adults agreed, one not asked, one minor with a guardian contact waiting on the capture, one without.
      await capture(tx, f, f.staff, "card_given", kavya);
      await capture(tx, f, f.staff, "staff_verbal", arjun);
      await capture(tx, f, f.staff, "not_asked", null);
      await capture(tx, f, f.staff, "not_asked", minor, { adult: false, guardian: "guardian@example.com" });
      await capture(tx, f, f.staff, "not_asked", null, { adult: false });
      // Owner: one adult not asked; the removed member: one adult agreed.
      await capture(tx, f, f.owner, "not_asked", owned);
      await capture(tx, f, f.removed, "card_given", null);
      // Drafts: Kavya's approved and handed over, Arjun's waiting, Kavya's older one (before the capture) approved: only one counts.
      await draft(tx, f.ws, kavya, "handed_over", f.owner);
      await draft(tx, f.ws, arjun, "waiting", null);
      await draft(tx, f.ws, kavya, "approved", f.owner, "now() - interval '2 days'");
      // The quoted pipeline: Kavya's quoted deal is backed by a confirmed price Fact; Farah's has no quote, so it does not count.
      await tx.query("INSERT INTO opportunities (workspace_id, person_id, stage, value_minor, currency) VALUES ($1::uuid, $2::uuid, 'quoted', 48500000, 'INR'), ($1::uuid, $3::uuid, 'quoted', 1000000, 'INR')", [f.ws, kavya, owned]);
      await tx.query("INSERT INTO facts (workspace_id, person_id, kind, value, quote, status) VALUES ($1::uuid, $2::uuid, 'price', to_jsonb('Rs 4,85,000'::text), 'The quote is Rs 4,85,000 for the kits.', 'confirmed')", [f.ws, kavya]);
    });
    const r = await loadStaffRecap(s.client, f.ws, f.ev);
    const by = (id: string) => r.rows.find((x) => x.memberId === id);
    assert.deepEqual(by(f.staff), { memberId: f.staff, name: f.staffEmail, captures: 5, adults: 3, agreed: 2, consentRate: 2 / 3, minors: 2, minorsWithGuardian: 1, draftsApproved: 1 });
    assert.deepEqual(by(f.owner), { memberId: f.owner, name: f.ownerEmail, captures: 1, adults: 1, agreed: 0, consentRate: 0, minors: 0, minorsWithGuardian: 0, draftsApproved: 0 });
    // member_emails() lists active members only: once removed, the member shows as a former member.
    await admin.query("UPDATE members SET removed_at = now() WHERE id = $1::uuid", [f.removed]);
    const after = await loadStaffRecap(s.client, f.ws, f.ev);
    assert.equal(after.rows.find((x) => x.memberId === f.removed)?.name, "A former member");
    assert.deepEqual(r.quoted, { minor: 48_500_000, deals: 1 });
    assert.equal(staffRecapView(r).quoted.value, "Quoted value ₹4,85,000");
    assert.equal(r.totals.draftsApproved, 1);

    // Another workspace reads nothing of it.
    const other = randomUUID();
    await withWorkspace(s.client, other, (tx) => tx.query("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, 'Other', $2)", [other, KEY_ID]));
    const none = await loadStaffRecap(s.client, other, f.ev);
    assert.deepEqual({ rows: none.rows, quoted: none.quoted }, { rows: [], quoted: { minor: 0, deals: 0 } });
  } finally {
    await app.end();
    await admin.end();
  }
});

test("W2-E6: the booth recap's cards count and the staff captures leave a card batch's cards out", { skip }, async () => {
  const app = await openAppPool();
  const admin = await openPool();
  try {
    const s = trustServices(app);
    const f = await fixture(s.client, admin);
    const ev = randomUUID();
    await withWorkspace(s.client, f.ws, (tx) => tx.query("INSERT INTO events (id, workspace_id, name, kind, notice_version) VALUES ($1::uuid, $2::uuid, 'Trade expo', 'trade_show', 'v1')", [ev, f.ws]));
    const g = { ...f, ev };
    const ctx = { workspaceId: f.ws, clockOffsetDays: 0 };
    const made = await createCardBatch(s.client, ctx, f.owner, {
      eventId: ev,
      estimate: batchEstimate(1, estimateBasis({ tokens: { inputTokens: 1, outputTokens: 0 }, rates: { inputPer1kInr: 0, outputPer1kInr: 0 }, mode: "sandbox", day: "2026-12-03" })),
    });
    assert.ok(made.ok);
    if (!made.ok) return;
    await confirmCardBatch(s.client, ctx, f.owner, ev, made.id, false);
    await withWorkspace(s.client, f.ws, async (tx) => {
      await capture(tx, g, f.staff, "card_given", null);
      await capture(tx, g, f.owner, "not_asked", null, { batch: made.id });
    });
    assert.equal((await loadEventRecap(s.client, f.ws, ev)).cardsCaptured, 1);
    const r = await loadStaffRecap(s.client, f.ws, ev);
    assert.deepEqual(r.rows.map((x) => [x.memberId, x.captures]), [[f.staff, 1]]);
  } finally {
    await app.end();
    await admin.end();
  }
});
