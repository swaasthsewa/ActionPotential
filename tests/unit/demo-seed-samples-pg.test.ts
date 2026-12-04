// Postgres test of the sample Reminders and the sample campaign in a fresh owner Demo_Copy (CR-02 W5-04; CR2-R31.3, with
// AC-R13.7, AC-R13.8, AC-R13.1, CR2-R11.1, CR2-R11.2, CR2-R21.1, CR2-R27.2, CR2-R27.3, CR2-P4). SKIPPED unless
// AP_TEST_DATABASE_URL is set. Each copy is made through signInAsPersona, as the demo route makes it, and read back through the
// App's own readers: Today's reminder list, the campaign list and waves, the Approval desk, eligibleAudience and the
// Consent_Gate. The copy's creation time is printed (the median of five copies on a warm process).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { signInAsPersona, type DemoPersona, type DemoSignIn } from "../../src/modules/demo/index.ts";
import { createPgDemoStore } from "../../src/modules/demo/pg-store.ts";
import { addDays, reminderToday } from "../../src/modules/next-action/reminders.ts";
import { loadTodayDashboard, loadUserReminders } from "../../src/views/today-store.ts";
import { campaignWaves, listCampaigns, waveDraftStates } from "../../src/modules/campaigns/pg-store.ts";
import { audienceFilter, countAudience, countLine } from "../../src/modules/campaigns/index.ts";
import { createPgAudienceReader } from "../../src/modules/consent/audience-pg.ts";
import { createConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { loadApprovals } from "../../src/views/approvals-store.ts";
import { approvalsPageView } from "../../src/views/approvals.ts";
import { lastDraftSince, loadRevivalData } from "../../src/views/revival-store.ts";
import { revivalRows } from "../../src/views/revival.ts";
import { asRole, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";

const MASTER = "test-master-key-not-a-secret-0123456789";
const BASE = "https://demo.example.test";
const SAMPLE_COUNT_LINE = "1 eligible · 1 no agreement to a follow-up";
const as = (pool: Pool, role: string): Pick<TxClient, "query"> => ({ query: (sql, params) => asRole(pool, role, null, (q) => q(sql, params as unknown[])) as never });

async function copyOf(app: Pool, persona: DemoPersona): Promise<{ s: DemoSignIn; client: TxClient; ms: number }> {
  const client = createPgTx(app as unknown as PgPool).client;
  const store = createPgDemoStore(client, as(app, "ap_web_login"), { masterKey: MASTER, appBaseUrl: BASE });
  const t0 = performance.now();
  const s = await signInAsPersona(store, persona, { masterKey: MASTER });
  return { s, client, ms: performance.now() - t0 };
}

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN;

test("a fresh owner copy holds 2 sample reminders (1 overdue) and 1 draft campaign whose drafts all pass the Consent_Gate (CR2-R31.3)", { skip }, async (t) => {
  const app = await openPool("ap_app");
  try {
    // A warm-up copy first, then five timed copies, as the demo route makes them on a warm process.
    await copyOf(app, "owner");
    const times: number[] = [];
    let last: Awaited<ReturnType<typeof copyOf>> | null = null;
    for (let i = 0; i < 5; i++) {
      last = await copyOf(app, "owner");
      times.push(last.ms);
    }
    t.diagnostic(`owner demo copy (signInAsPersona), median of 5: ${median(times).toFixed(1)} ms (${times.map((x) => x.toFixed(0)).join(", ")})`);
    const { s, client } = last!;
    const ws = s.plan.workspace.id;
    const ctx = { workspaceId: ws, clockOffsetDays: 0 };
    const q = async (sql: string, params: unknown[] = []): Promise<Row[]> => (await asRole(app, "ap_app", ws, (run) => run(sql, params))).rows;
    const personId = async (name: string) => String((await q("SELECT id FROM people WHERE workspace_id = $1::uuid AND display_name = $2", [ws, name]))[0]?.id);
    const gate = createConsentGate({ store: createPgConsentStore(client) });
    const reader = createPgAudienceReader({ client, runner: { run: (id, fn) => withWorkspace(client, id, () => fn()) } });

    await t.test("Today lists two reminders for seeded people: one 2 days overdue, one due tomorrow", async () => {
      const today = reminderToday(ctx, "Asia/Kolkata");
      const list = await loadUserReminders(client, ctx);
      assert.equal(list.today, today);
      const items = list.items.map((i) => ({ name: i.name, dueOn: i.reminder.dueOn, kind: i.reminder.kind, note: i.reminder.note, done: i.reminder.doneAt }));
      assert.deepEqual(items, [
        { name: "Suresh Kulkarni", dueOn: addDays(today, -2), kind: "follow_up", note: "Send the revised catalogue and the price for two lots", done: null },
        { name: "Rohan Mehta", dueOn: addDays(today, 1), kind: "call", note: "Call about the drawing instrument boxes", done: null },
      ]);
      assert.equal(list.items.filter((i) => i.reminder.dueOn < today).length, 1, "one overdue");
      // The overdue one is for a person who agreed to a follow-up by email.
      assert.deepEqual(await gate.allow({ personId: await personId("Suresh Kulkarni"), purpose: "follow_up", channel: "email" }, ctx), { allowed: true });
      // Written through the reminder service: one schedule audit row each, made by the copy's owner.
      const member = String((await q("SELECT id FROM members WHERE workspace_id = $1::uuid", [ws]))[0]?.id);
      const rows = await q("SELECT created_by, created_at FROM reminders WHERE workspace_id = $1::uuid ORDER BY due_on", [ws]);
      assert.deepEqual(rows.map((r) => r.created_by), [member, member]);
      // The overdue one was set on the day it fell due, 2 days before the copy was made (the rule refuses a past date).
      assert.equal(Math.floor((rows[0]!.created_at as Date).getTime() / 1000), Math.floor((Date.parse(s.plan.createdAt) - 2 * 86_400_000) / 1000));
      const audit = await q("SELECT actor FROM audit_log WHERE workspace_id = $1::uuid AND action = 'reminder.schedule'", [ws]);
      assert.deepEqual(audit.map((a) => a.actor), [member, member]);
    });

    await t.test("one campaign with one launched wave; its drafts wait on the Approval desk, Simulated, and nothing is sent", async () => {
      const list = await listCampaigns(client, ws);
      assert.equal(list.length, 1);
      const c = list[0]!;
      assert.deepEqual([c.campaign.name, c.campaign.purpose, c.campaign.channel, c.campaign.filter, c.campaign.subject], ["New term catalogue", "follow_up", "email", { tag: "hot" }, "The new term catalogue"]);
      assert.equal(c.waves, 1);
      assert.equal(c.sent, 0);
      const waves = await campaignWaves(client, ws, c.campaign.id);
      assert.deepEqual(waves.map((w) => [w.wave, w.drafted, w.excluded, w.queued]), [[1, 1, 1, 0]]);
      assert.equal(c.drafts, 1);
      // Its purpose and channel are what most seeded people agreed to; the Hot filter keeps the campaign small.
      const all = await reader({ purpose: "follow_up", channel: "email" }, ctx);
      assert.ok(all.eligible.length >= 2, "at least two seeded people agreed to a follow-up by email");

      const drafts = await q("SELECT id, person_id, status, origin, purpose, channel, simulated, sent_confirmed_at, handed_over_at, evidence_refs::jsonb ->> 'subject' AS subject, body FROM drafts WHERE workspace_id = $1::uuid AND campaign_id = $2::uuid", [ws, c.campaign.id]);
      assert.equal(drafts.length, c.drafts);
      for (const d of drafts) {
        assert.deepEqual([d.status, d.origin, d.purpose, d.channel, d.subject, d.simulated, d.sent_confirmed_at, d.handed_over_at], ["waiting", "campaign", "follow_up", "email", "The new term catalogue", true, null, null]);
        assert.match(String(d.body), /the new term catalogue is ready/);
        assert.match(String(d.body), new RegExp(`${BASE.replace(/\./g, "\\.")}/c/r/`), "the footer carries the receipt's withdraw link");
        assert.deepEqual(await gate.allow({ personId: String(d.person_id), purpose: "follow_up", channel: "email", use: "campaign" }, ctx), { allowed: true });
      }
      assert.deepEqual((await waveDraftStates(client, ws, c.campaign.id)).map((x) => x.status), drafts.map(() => "waiting"));
      // No draft of any kind was sent or handed over in the copy.
      assert.deepEqual(await q("SELECT count(*)::int AS n FROM drafts WHERE workspace_id = $1::uuid AND (status <> 'waiting' OR sent_confirmed_at IS NOT NULL)", [ws]), [{ n: 0 }]);

      // Exactly the people eligibleAudience counts as eligible got a draft; everyone it excluded got none.
      const audience = await reader(audienceFilter(c.campaign), ctx);
      const drafted = drafts.map((d) => String(d.person_id)).sort();
      assert.deepEqual(audience.eligible.map((p) => p.id).sort(), drafted);
      const names = async (ids: string[]) => (await q("SELECT display_name FROM people WHERE workspace_id = $1::uuid AND id = ANY($2::uuid[]) ORDER BY display_name", [ws, ids])).map((r) => r.display_name);
      assert.deepEqual(await names(drafted), ["Rohan Mehta"]);
      // The campaign page's count line (CR2-R27.1), which tests/e2e/campaigns.spec.ts reads in a fresh copy.
      assert.equal(countLine(countAudience(audience), "follow_up", "whatsapp"), SAMPLE_COUNT_LINE);
      const excluded = audience.excluded.map((x) => x.personId);
      assert.deepEqual(await names(excluded), ["Priya Nair"], "her card gave no agreement to messages");
      for (const id of excluded) {
        assert.equal(drafted.includes(id), false);
        assert.equal((await gate.allow({ personId: id, purpose: "follow_up", channel: "email", use: "campaign" }, ctx)).allowed, false);
      }
      const members = await q("SELECT eligibility, reason, draft_id FROM campaign_members WHERE workspace_id = $1::uuid AND campaign_id = $2::uuid ORDER BY eligibility, reason", [ws, c.campaign.id]);
      assert.equal(members.filter((m) => m.eligibility === "eligible" && m.draft_id !== null).length, drafts.length);
      assert.equal(members.filter((m) => m.eligibility === "excluded" && m.draft_id === null).length, excluded.length);

      // The Approval desk and Today count them; the desk shows each as Simulated.
      const desk = approvalsPageView({ ok: true, records: await loadApprovals(client, ws), sandbox: true });
      assert.equal(desk.sentence, "1 draft is waiting for your approval");
      assert.equal((await loadApprovals(client, ws, c.campaign.id)).length, drafts.length);
      assert.equal((await loadTodayDashboard(client, ws)).summary.draftsWaiting, drafts.length);
      const audit = await q("SELECT action FROM audit_log WHERE workspace_id = $1::uuid AND action IN ('campaign.create', 'campaign.launch_wave') ORDER BY action", [ws]);
      assert.deepEqual(audit.map((a) => a.action), ["campaign.create", "campaign.launch_wave"]);

      // No seeded draft falls after a quiet deal's last message, so no revival cooldown starts (AC-R10.5): Kabir Mehta's and
      // Suresh Kulkarni's revivals stay open.
      for (const name of ["Kabir Mehta", "Suresh Kulkarni"]) assert.equal(await lastDraftSince(client, ws, await personId(name), "1970-01-01T00:00:00Z"), null, name);
      assert.deepEqual(revivalRows(await loadRevivalData(client, ws)).map((r) => r.name), ["Kabir Mehta"]);
    });
  } finally {
    await app.end();
  }
});

test("the booth staff and admissions officer copies hold no sample reminders or campaign (they hold no seeded case to use)", { skip }, async () => {
  const app = await openPool("ap_app");
  try {
    for (const persona of ["booth_staff", "admissions_officer"] as const) {
      const { s } = await copyOf(app, persona);
      const ws = s.plan.workspace.id;
      const n = async (table: string) => (await asRole(app, "ap_app", ws, (q) => q(`SELECT count(*)::int AS n FROM ${table} WHERE workspace_id = $1::uuid`, [ws]))).rows[0]?.n;
      assert.deepEqual([await n("reminders"), await n("campaigns"), await n("drafts")], [0, 0, 0], persona);
    }
  } finally {
    await app.end();
  }
});
