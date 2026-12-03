// Plan limits at the enforcement points, against a real Postgres (CR-01 tasks 63.2 and 63.3; CR1-R56.2, CR1-R56.3,
// CR1-R56.5, CR1-R56.6, CR1-R56.7, CR1-P10, CR1-P11). SKIPPED unless AP_TEST_DATABASE_URL is set.
//   * Hard limits refuse inside the action's transaction (LimitRefused) and leave nothing: imports (imports_month,
//     import_max_mb), member invites (members), event creation (events_active) and MCP keys (mcp_keys, the old key kept).
//   * The AI Gateway's budget store: the day is capped by the plan's ai_tokens_day and AI_DAILY_TOKEN_BUDGET together, and a
//     hard ai_tokens_month refuses and rolls the day's reservation back (CR1-P11); adjust() moves the month counter too.
//   * Soft and never-refused counts: captures past a soft limit are stored with the overage recorded; a capture sent again
//     counts nothing; the capture sync is never refused, even under a hard plan.
//   * CR1-P10: with every limit at 0 and hard, the receipt page, withdrawal, the person's export, erasure (request and
//     completion), the owner's person export, the ledger export and its verify, the visitor consent form (stored and counted)
//     and the Consent_Gate all still work through the functions their routes call.
// The plan rows are written straight into workspace_plans by the test's superuser connection; ops_assign_plan is covered by
// tests/unit/ops-plans-pg.test.ts. DATA LEFT BEHIND: the ledger is append-only, so the workspaces stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { now, systemNow } from "../../src/platform/clock/index.ts";
import { newToken, hashToken } from "../../src/platform/security/tokens.ts";
import { issueChallenge, leadingZeroBits, POW_BITS } from "../../src/platform/security/pow.ts";
import { LIMIT_KEYS, monthOf, type PlanLimits } from "../../src/platform/limits/index.ts";
import { usage } from "../../src/platform/limits/pg-store.ts";
import { countVisitorForm, isLimitRefused } from "../../src/platform/limits/enforce.ts";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { createSqlBudgetStore } from "../../src/platform/ai-gateway/budget-store.ts";
import type { ReserveAnswer } from "../../src/platform/ai-gateway/budget-contracts.ts";
import { createPgAuditWriter } from "../../src/platform/audit/index.ts";
import { createPgImportWriteStore } from "../../src/modules/imports/pg-store.ts";
import { createPgCaptureStore } from "../../src/modules/capture/pg-store.ts";
import { createPgMcpKeyStore } from "../../src/modules/mcp-key/pg-store.ts";
import { createWithdrawalService } from "../../src/modules/drafts/index.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { createPgPersonDirectory } from "../../src/modules/identity/pg-store.ts";
import { openErasureRequests } from "../../src/modules/erasure/pg-store.ts";
import { isDemoCopy } from "../../src/modules/demo/pg-store.ts";
import { createPgMembersStore } from "../../src/views/admin-members-store.ts";
import { createPgEventStore } from "../../src/views/events-store.ts";
import { eventToken, STANDARD_NOTICE } from "../../src/views/events.ts";
import { createPgEventContextLoader, createPgPersonWriter, createPgPublicResolver, issueReceiptToken, loadBusiness, receiptById } from "../../src/views/public-store.ts";
import { receiptPageView, submitVisitor, withdrawAction, type ReceiptDeps, type VisitorDeps } from "../../src/views/public-consent.ts";
import { completeErasureAction, ownerExportAction, receiptEraseAction, receiptExportAction, type ReceiptErasureDeps } from "../../src/views/erasure.ts";
import { exportAction, verifyPostedCopy } from "../../src/views/consent.ts";
import { createPgHolderStore } from "../../src/views/holder-store.ts";
import { loadLimitState } from "../../src/views/limit-notices-store.ts";
import { limitNotices, NOTICE_KEYS } from "../../src/views/limit-notices.ts";
import { openPool, skip, type Pool } from "./pg-helpers.ts";
import { MASTER, newTrustWorkspace, openAppPool, seedPerson, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

type S = ReturnType<typeof trustServices>;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const hard = (value: number) => ({ value, mode: "hard" as const });
const soft = (value: number) => ({ value, mode: "soft" as const });

async function withPools(fn: (app: Awaited<ReturnType<typeof openAppPool>>, admin: Pool) => Promise<void>): Promise<void> {
  const app = await openAppPool();
  const admin = await openPool();
  try {
    await fn(app, admin);
  } finally {
    await app.end();
    await admin.end();
  }
}

/** Gives the workspace a current plan row holding `limits` (any plan version is the reference; the row's copy is read). */
async function setPlan(admin: Pool, ws: string, limits: PlanLimits): Promise<void> {
  await admin.query("UPDATE workspace_plans SET ended_at = now() WHERE workspace_id = $1::uuid AND ended_at IS NULL", [ws]);
  await admin.query(
    "INSERT INTO workspace_plans (workspace_id, plan_id, plan_code, plan_version, plan_name, limits) SELECT $1::uuid, p.id, 'pgt_enforce', 1, 'Enforcement test', $2::jsonb FROM plans p WHERE p.code = 'demo' ORDER BY p.version LIMIT 1",
    [ws, JSON.stringify(limits)],
  );
}

const everyZeroHard = (): PlanLimits => Object.fromEntries(LIMIT_KEYS.map((k) => [k, hard(0)])) as PlanLimits;
const count = async (admin: Pool, sql: string, params: unknown[]): Promise<number> => Number((await admin.query(sql, params)).rows[0]?.n ?? 0);
const monthCounter = (s: S, ws: string, key: Parameters<typeof usage>[3]) => withWorkspace(s.client, ws, (tx) => usage(tx, ws, monthOf(systemNow()), key));

/** Whether an upsert stored a new capture ({ id, created }); the other shapes are refusals this test does not expect. */
const created = (r: object): boolean => "created" in r && r.created === true;

/** The limit a budget reservation was refused by, or "reserved" (CR2-R16.3). */
const refused = (a: ReserveAnswer): string => (a === true ? "reserved" : a.limit);
const refusedOn = (key: string) => (e: unknown): boolean => isLimitRefused(e) && e.key === key;

async function newEvent(s: S, w: Workspace, name = "Limits Expo"): Promise<{ id: string; token: string }> {
  const id = randomUUID();
  const t = eventToken(MASTER, w.ws, id);
  await createPgEventStore(s.client).create(w.ws, w.owner, { id, name, kind: "trade_show", venue: null, startsOn: null, endsOn: null, noticeText: STANDARD_NOTICE, noticeVersion: "v1", tokenHash: t.hash });
  return { id, token: t.token };
}

const capture = (eventId: string, id: string) => ({
  clientCaptureId: id,
  eventId,
  tag: "hot" as const,
  agreement: "card_given" as const,
  note: null,
  capturedAt: systemNow().toISOString(),
  startedAt: null,
  savedAt: null,
  image: PNG,
  imageType: "png" as const,
  source: "card_photo" as const,
  badge: null,
  audio: null,
  audioType: null,
  adult: null,
  guardianContact: null,
});

test("CR1-R56.5: a hard imports_month or import_max_mb refuses the import in its own transaction; an accepted one counts once", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    await setPlan(admin, w.ws, { imports_month: hard(1), import_max_mb: hard(1) });
    const store = createPgImportWriteStore(s.client);
    const input = (text: string, sizeBytes: number) => ({ source: "whatsapp" as const, fileHash: createHash("sha256").update(text).digest("hex"), startedBy: w.owner, pendingText: text, status: "needs_answer", counts: {}, errors: [], sizeBytes });
    // Over the per-file size: refused before anything is written, and nothing is counted.
    await assert.rejects(store.create(w.ws, input("too big", 2 * 1_048_576)), refusedOn("import_max_mb"));
    const first = await store.create(w.ws, input("first chat", 1000));
    assert.equal(first.created, true);
    // The same file again is the same import: not refused, not counted.
    assert.deepEqual(await store.create(w.ws, input("first chat", 1000)), { id: first.id, created: false });
    await assert.rejects(store.create(w.ws, input("second chat", 1000)), refusedOn("imports_month"));
    assert.equal(await count(admin, "SELECT count(*) AS n FROM imports WHERE workspace_id = $1::uuid", [w.ws]), 1, "the refused import left no row");
    assert.equal(await count(admin, "SELECT count(*) AS n FROM source_items WHERE workspace_id = $1::uuid AND kind = 'pending_export'", [w.ws]), 1);
    assert.equal(await count(admin, "SELECT count(*) AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'import.start'", [w.ws]), 1);
    assert.deepEqual(await monthCounter(s, w.ws, "imports_month"), { value: 1, overage: 0 });
  });
});

test("CR1-R56.3: members (with open invites), events_active and mcp_keys refuse at a hard limit and write nothing", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const keys = createPgMcpKeyStore(s.client);
    await keys.replace(w.ws, w.owner, hashToken(`apmcp_${randomUUID()}`));
    await setPlan(admin, w.ws, { members: hard(3), events_active: hard(0), mcp_keys: hard(0) });

    // The owner and staff member take two places; one invite takes the third, the next is refused.
    const members = createPgMembersStore(s.client);
    const invite = (n: number) => members.createInvite(w.ws, w.owner, { email: `invitee-${n}-${w.ws.slice(0, 8)}@example.com`, role: "staff", tokenHash: newToken().hash });
    assert.equal((await invite(1)).ok, true);
    await assert.rejects(invite(2), refusedOn("members"));
    assert.equal(await count(admin, "SELECT count(*) AS n FROM invites WHERE workspace_id = $1::uuid", [w.ws]), 1);
    assert.equal(await count(admin, "SELECT count(*) AS n FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'invite'", [w.ws]), 1);

    await assert.rejects(newEvent(s, w), refusedOn("events_active"));
    assert.equal(await count(admin, "SELECT count(*) AS n FROM events WHERE workspace_id = $1::uuid", [w.ws]), 0);
    assert.equal(await count(admin, "SELECT count(*) AS n FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'visitor_form'", [w.ws]), 0);

    // The refused replacement rolls back the removal too: the old key still works.
    await assert.rejects(keys.replace(w.ws, w.owner, hashToken(`apmcp_${randomUUID()}`)), refusedOn("mcp_keys"));
    assert.equal(await count(admin, "SELECT count(*) AS n FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'mcp_key' AND revoked_at IS NULL", [w.ws]), 1);
    assert.equal(await count(admin, "SELECT count(*) AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'mcp_key.create'", [w.ws]), 1);

    // Raised: the same actions go ahead.
    await setPlan(admin, w.ws, { members: hard(4), events_active: soft(0), mcp_keys: hard(1) });
    assert.equal((await invite(3)).ok, true);
    await newEvent(s, w);
    assert.deepEqual(await keys.replace(w.ws, w.owner, hashToken(`apmcp_${randomUUID()}`)), { replaced: true });
    // A soft standing overage is recorded as the month's peak.
    assert.deepEqual(await monthCounter(s, w.ws, "events_active"), { value: 1, overage: 1 }, "the new event, past a soft 0");
  });
});

test("CR1-R56.6, CR1-R56.7: captures are stored and counted past a soft limit and even a hard one; one sent again counts nothing", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const ev = await newEvent(s, w);
    await setPlan(admin, w.ws, { captures_month: soft(1), storage_mb: soft(0) });
    const store = createPgCaptureStore(s.client);
    const a = `lim-${randomUUID().slice(0, 12)}`;
    assert.equal(created(await store.upsert(w.ws, w.staff, capture(ev.id, a))), true);
    assert.equal(created(await store.upsert(w.ws, w.staff, capture(ev.id, `${a}-b`))), true);
    assert.equal(created(await store.upsert(w.ws, w.staff, capture(ev.id, a))), false, "sent again");
    assert.deepEqual(await monthCounter(s, w.ws, "captures_month"), { value: 2, overage: 1 });
    assert.ok((await monthCounter(s, w.ws, "storage_mb")).overage >= 1, "the photo bytes past a 0 MB soft storage limit are recorded");

    await setPlan(admin, w.ws, { captures_month: hard(0) });
    assert.equal(created(await store.upsert(w.ws, w.staff, capture(ev.id, `${a}-c`))), true, "the capture sync never refuses");
    assert.equal((await monthCounter(s, w.ws, "captures_month")).value, 3);
    assert.equal(await count(admin, "SELECT count(*) AS n FROM captures WHERE workspace_id = $1::uuid AND client_capture_id LIKE $2", [w.ws, `${a}%`]), 3);
  });
});

test("CR1-R56.3, CR1-P11: the AI budget is capped by the plan's day value and AI_DAILY_TOKEN_BUDGET; a hard month refuses and rolls the day back", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const budget = createSqlBudgetStore(s.client);
    const day = async () => count(admin, "SELECT coalesce(sum(tokens), 0) AS n FROM ai_usage WHERE workspace_id = $1::uuid", [w.ws]);

    // No plan: the global budget alone, and the month is counted.
    assert.equal(await budget.reserve(w.ctx, 40, 1000), true);
    assert.deepEqual(await monthCounter(s, w.ws, "ai_tokens_month"), { value: 40, overage: 0 });

    // A hard day value lowers the global budget; it never raises it.
    await setPlan(admin, w.ws, { ai_tokens_day: hard(100), ai_tokens_month: hard(150) });
    assert.equal(refused(await budget.reserve(w.ctx, 70, 1000)), "plan_day", "40 + 70 is past the plan's 100");
    assert.equal(await budget.reserve(w.ctx, 50, 1000), true);
    assert.equal(refused(await budget.reserve(w.ctx, 20, 60)), "daily", "the global 60 is lower than the plan's 100");
    await setPlan(admin, w.ws, { ai_tokens_day: hard(10_000), ai_tokens_month: hard(150) });
    // 90 this month: 70 more would pass the month's 150, so the day's reservation is rolled back with it.
    assert.equal(await day(), 90);
    assert.equal(refused(await budget.reserve(w.ctx, 70, 1000)), "plan_month");
    assert.equal(await day(), 90, "the day's reservation went with the refused month");
    assert.deepEqual(await monthCounter(s, w.ws, "ai_tokens_month"), { value: 90, overage: 0 });
    // adjust() moves the month by the same delta as the day.
    await budget.adjust(w.ctx, -30);
    assert.equal(await day(), 60);
    assert.equal((await monthCounter(s, w.ws, "ai_tokens_month")).value, 60);
    // Spent tokens past a soft month limit are counted and the overage recorded.
    await setPlan(admin, w.ws, { ai_tokens_month: soft(80) });
    await budget.adjust(w.ctx, 40);
    assert.deepEqual(await monthCounter(s, w.ws, "ai_tokens_month"), { value: 100, overage: 20 });
  });
});

test("CR1-R56.4: the notices read the plan and the figures in one transaction, and are empty for a demo copy or no plan", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const none = await loadLimitState(s.client, w.ws, NOTICE_KEYS);
    assert.deepEqual([none.limits, none.levels], [null, {}]);
    await setPlan(admin, w.ws, { members: hard(2), captures_month: soft(10), mcp_calls_minute: hard(5) });
    await withWorkspace(s.client, w.ws, (tx) => tx.query("INSERT INTO usage_counters (workspace_id, month, key, value) VALUES ($1::uuid, date_trunc('month', now() AT TIME ZONE 'UTC')::date, 'captures_month', 8)", [w.ws]));
    const st = await loadLimitState(s.client, w.ws, NOTICE_KEYS);
    assert.deepEqual(st.levels, { members: 2, captures_month: 8 }, "only the limited keys with a figure are measured");
    const notices = limitNotices({ ...st, demo: false, globalBudget: 100_000 });
    assert.deepEqual(notices.map((n) => [n.key, n.tone]), [["members", "coral"], ["captures_month", "sun"]]);
    assert.match(notices[1]?.text ?? "", /^You have used 8 of 10 captures this month\. The count resets on 1 \w+\.$/);
    assert.deepEqual(limitNotices({ ...st, demo: true, globalBudget: 100_000 }), []);
  });
});

test("CR1-P10: with every limit at 0 and hard, the person's rights, the visitor form and the Consent_Gate still work", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { name: "Never Limited Traders" });
    const me = await seedPerson(s, w, `Nl${randomUUID().slice(0, 8)}`, 141);
    const other = await seedPerson(s, w, `No${randomUUID().slice(0, 8)}`, 142);
    const ev = await newEvent(s, w, "Rights Expo");
    const t = newToken();
    await issueReceiptToken(s.client, w.ws, me.receipts[0], t.hash);
    await setPlan(admin, w.ws, everyZeroHard());

    const resolver = createPgPublicResolver(app);
    const receipt: ReceiptDeps = {
      resolver,
      consent: s.consent,
      receiptById: (ws, id) => receiptById(s.client, ws, id),
      business: (ws) => loadBusiness(s.client, ws),
      loadEvent: createPgEventContextLoader(s.client),
      withdrawal: createWithdrawalService({ recorder: s.recorder, consent: s.consent, store: createPgDraftStore(s.client), people: createPgPersonDirectory(s.client), tx: s.tx.runner, audit: createPgAuditWriter(s.client) }),
    };
    const erasure: ReceiptErasureDeps & { isDemoCopy(ws: string): Promise<boolean> } = {
      resolver,
      receiptById: (ws, id) => receiptById(s.client, ws, id),
      business: (ws) => loadBusiness(s.client, ws),
      service: s.erasure,
      consent: s.consent,
      holder: createPgHolderStore(s.client),
      isDemoCopy: (ws) => isDemoCopy(s.client, ws),
    };

    // The receipt page and withdrawal.
    const page = await receiptPageView(receipt, t.token);
    assert.equal(page.state, "ready");
    const followUp = page.items.find((i) => i.purpose === "follow_up");
    assert.ok(followUp?.receiptId);
    assert.equal((await withdrawAction(receipt, t.token, "", followUp.receiptId)).ok, true);
    // The person's export, then the erasure request and its completion by the owner.
    const mine = await receiptExportAction(erasure, t.token);
    assert.equal(mine.ok, true);
    assert.match((await receiptEraseAction(erasure, t.token)).location, /\?erasure_requested=1&due=/);
    const open = await openErasureRequests(s.client, w.ws);
    assert.equal(open.length, 1);
    // The owner's export of another person, before the erasure completes.
    assert.equal((await ownerExportAction({ ...w.ctx, role: "owner" }, other.id, s.erasure)).ok, true);
    assert.equal((await completeErasureAction({ ...w.ctx, role: "owner" }, w.owner, open[0]?.id ?? "", s.erasure)).location, "/?erasure=completed");
    // The ledger export and its check.
    const ledger = await exportAction("owner", w.ws, s.exporter, systemNow());
    assert.ok(ledger.ok);
    if (!ledger.ok) return;
    const verified = verifyPostedCopy("owner", w.ws, s.keys, ledger.body, Buffer.byteLength(ledger.body, "utf8"));
    assert.deepEqual([verified.status, verified.body.ok], [200, true]);
    // The Consent_Gate decides on consent alone.
    assert.deepEqual(await s.gate.allow({ personId: other.id, purpose: "follow_up", channel: "email" }, w.ctx), { allowed: true });

    // The visitor consent form: stored and counted, past a hard 0.
    const challenge = issueChallenge(MASTER, systemNow().getTime());
    let nonce = 0;
    while (leadingZeroBits(createHash("sha256").update(`${challenge}:${nonce}`).digest()) < POW_BITS) nonce++;
    const visitor: VisitorDeps = {
      resolver,
      loadEvent: createPgEventContextLoader(s.client),
      people: createPgPersonWriter(s.client),
      recorderFor: () => s.recorder,
      issueReceiptToken: (ws, receiptId, hash) => issueReceiptToken(s.client, ws, receiptId, hash),
      countVisit: (ws, ctx) => countVisitorForm(s.client, ws, now(ctx)),
      tx: s.tx.runner,
      powSecret: MASTER,
      nowMs: () => systemNow().getTime(),
    };
    const sent = await submitVisitor(visitor, ev.token, { name: "Visitor Over Limit", email: `visitor-${w.ws.slice(0, 8)}@example.com`, phone: "", organisation: "", website: "", powChallenge: challenge, powNonce: String(nonce), ticked: ["follow_up"] });
    assert.equal(sent.ok, true);
    assert.equal((await monthCounter(s, w.ws, "captures_month")).value, 1, "a visitor form over the capture limit is stored and counted");
    assert.equal(await isDemoCopy(s.client, w.ws), false);
    assert.deepEqual(await s.verifier.verifyStored(w.ctx), { ok: true, keysTrusted: true });
  });
});
