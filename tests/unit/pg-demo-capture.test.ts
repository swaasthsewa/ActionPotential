// Postgres tests for the DemoStore (task 25.2) and Expo_Mode capture sync (tasks 21.3, 21.4).
// AC-R13.2a, AC-R27.6, AC-R13.2b, AC-R3.5, AC-P7. SKIPPED unless AP_TEST_DATABASE_URL is set.
// Feature: action-potential, Property 7: Offline capture syncs exactly once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { signInAsPersona } from "../../src/modules/demo/index.ts";
import { createPgDemoStore } from "../../src/modules/demo/pg-store.ts";
import { createPgCaptureStore } from "../../src/modules/capture/pg-store.ts";
import { syncCapture } from "../../src/modules/capture/index.ts";
import { mulberry32 } from "./consent-fakes.ts";
import { asRole, hasCode, openPool, skip, type Pool } from "./pg-helpers.ts";

const MASTER = "test-master-key-not-a-secret-0123456789";
const as = (pool: Pool, role: string): Pick<TxClient, "query"> => ({ query: (sql, params) => asRole(pool, role, null, (q) => q(sql, params as unknown[])) as never });
const PNG = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...randomBytes(16)]);

async function demoCopy(pool: Pool, persona: "owner" | "booth_staff" = "owner") {
  const store = createPgDemoStore(createPgTx(pool as unknown as PgPool).client, as(pool, "ap_web_login"));
  return signInAsPersona(store, persona, { masterKey: MASTER });
}

test("two demo sign-ins give two private copies with their own key ids, members and sessions", { skip }, async () => {
  const app = await openPool("ap_app");
  const admin = await openPool();
  try {
    const a = await demoCopy(app);
    const b = await demoCopy(app);
    assert.notEqual(a.plan.workspace.id, b.plan.workspace.id);
    assert.notEqual(a.plan.workspace.signingKeyId, b.plan.workspace.signingKeyId);
    for (const s of [a, b]) {
      const r = (await asRole(admin, "ap_web_login", null, (q) => q("SELECT workspace_id, role FROM auth_resolve_session($1, now())", [s.session.tokenHash]))).rows[0];
      assert.equal(r.workspace_id, s.plan.workspace.id);
      assert.equal(r.role, "owner");
    }
    // Copy A cannot see copy B's events.
    const seen = await asRole(app, "ap_app", a.plan.workspace.id, (q) => q("SELECT count(*)::int AS n FROM events WHERE workspace_id = $1::uuid", [b.plan.workspace.id]));
    assert.equal(seen.rows[0].n, 0);
    const own = await asRole(app, "ap_app", a.plan.workspace.id, (q) => q("SELECT count(*)::int AS n FROM captures"));
    assert.ok(Number(own.rows[0].n) > 0, "the seed's captures are in the copy");
    // A demo user has no usable password.
    const cred = (await asRole(admin, "ap_web_login", null, (q) => q("SELECT * FROM auth_find_credentials($1)", [a.plan.member.email]))).rows[0];
    assert.equal(cred?.password_hash, "!");
  } finally {
    await app.end();
    await admin.end();
  }
});

test("demo_create_user refuses a real-looking email and a workspace that is not a live demo copy", { skip }, async () => {
  const admin = await openPool();
  try {
    const call = (email: string, ws: string) => asRole(admin, "ap_web_login", null, (q) => q("SELECT demo_create_user(gen_random_uuid(), $1, $2::uuid)", [email, ws]));
    const app = await openPool("ap_app");
    const a = await demoCopy(app);
    await app.end();
    await assert.rejects(() => call("someone@example.com", a.plan.workspace.id), hasCode("23514"));
    const plain = (await admin.query("INSERT INTO workspaces (name, signing_key_id) VALUES ('plain', 'k1') RETURNING id")).rows[0].id as string;
    await assert.rejects(() => call("x-1@demo.test", plain), hasCode("42501"));
  } finally {
    await admin.end();
  }
});

test("an expired demo copy is purged with its captures, users and sessions", { skip }, async () => {
  const app = await openPool("ap_app");
  const admin = await openPool();
  try {
    const a = await demoCopy(app, "booth_staff");
    const ws = a.plan.workspace.id;
    // demo_expires_at is immutable through the app; the test moves it back as the database owner.
    await admin.query("ALTER TABLE workspaces DISABLE TRIGGER workspaces_demo_expiry_immutable");
    try {
      await admin.query("UPDATE workspaces SET demo_expires_at = now() - interval '1 hour' WHERE id = $1::uuid", [ws]);
    } finally {
      await admin.query("ALTER TABLE workspaces ENABLE TRIGGER workspaces_demo_expiry_immutable");
    }
    const counts = (await asRole(app, "ap_app", null, (q) => q("SELECT purge_demo_workspace($1::uuid) AS c", [ws]))).rows[0].c as Record<string, number>;
    assert.ok(counts.captures > 0);
    assert.equal(counts.users, 1);
    assert.equal(counts.sessions, 1);
    assert.equal(counts.workspaces, 1);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM users WHERE id = $1::uuid", [a.plan.member.userId])).rows[0].n, 0);
  } finally {
    await app.end();
    await admin.end();
  }
});

test("Property 7: random repeated and interleaved syncs store each client id exactly once (100 iterations)", { skip }, async () => {
  const app = await openPool("ap_app", 8);
  try {
    const a = await demoCopy(app, "booth_staff");
    const ws = a.plan.workspace.id;
    const eventId = a.plan.events[0].id;
    const member = (await asRole(app, "ap_app", ws, (q) => q("SELECT id FROM members LIMIT 1"))).rows[0].id as string;
    const store = createPgCaptureStore(createPgTx(app as unknown as PgPool).client);
    const seed = Number(process.env.FAST_CHECK_SEED ?? 20261201);
    const rnd = mulberry32(seed);
    const distinct = new Set<string>();
    for (let i = 0; i < 100; i++) {
      // A queue of 1 to 4 captures; each is sent 1 to 4 times, in a random order, some of them at the same moment.
      const ids = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => randomBytes(12).toString("hex"));
      ids.forEach((id) => distinct.add(id));
      const sends = ids.flatMap((id) => Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => id)).sort(() => rnd() - 0.5);
      const batch = (id: string) => syncCapture(store, ws, member, { clientCaptureId: id, eventId, tag: "warm", agreement: "not_asked", note: null, capturedAt: null, image: PNG() }, new Date().toISOString());
      const together = sends.slice(0, Math.ceil(sends.length / 2));
      const after = sends.slice(together.length);
      const results = [...(await Promise.all(together.map(batch))), ...(await Promise.all(after.map(batch)))];
      assert.ok(results.every((r) => r.ok), `iteration ${i} (seed ${seed})`);
    }
    const stored = await asRole(app, "ap_app", ws, (q) => q("SELECT count(*)::int AS n FROM captures WHERE client_capture_id NOT LIKE 'seed-%'"));
    const jobs = await asRole(app, "ap_app", ws, (q) => q("SELECT count(*)::int AS n FROM jobs WHERE queue = 'capture_process'"));
    assert.equal(stored.rows[0].n, distinct.size, `stored rows equal distinct client ids (seed ${seed})`);
    assert.equal(jobs.rows[0].n, distinct.size, "one processing job per capture");
  } finally {
    await app.end();
  }
});

// ---- the stalled deal in the owner's copy (tasks 23.5, 25.2) ----

import { createPgRevivalStore } from "../../src/job-deps.ts";
import { score as revivalScore, createRevivalEngine } from "../../src/modules/revival/index.ts";
import { createConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createPgConsentStore } from "../../src/modules/consent/ledger/pg-store.ts";
import { createDraftService } from "../../src/modules/drafts/index.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { createPgPersonDirectory } from "../../src/modules/identity/pg-store.ts";
import { createGateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";

test("the owner's copy lists the stalled deal at score 82, and Revive puts a draft on the Approval desk", { skip }, async () => {
  const app = await openPool("ap_app");
  try {
    const store = createPgDemoStore(createPgTx(app as unknown as PgPool).client, as(app, "ap_web_login"), { masterKey: MASTER });
    const s = await signInAsPersona(store, "owner", { masterKey: MASTER });
    const ws = s.plan.workspace.id;
    const client = createPgTx(app as unknown as PgPool).client;
    // The copy also holds the dashboard cases' open deals (CR1-R49.1); the stalled deal is Kabir Mehta's, his only one.
    const kabir = String((await asRole(app, "ap_app", ws, (q) => q("SELECT id FROM people WHERE display_name = 'Kabir Mehta'"))).rows[0]?.id);
    const open = (await createPgRevivalStore(client).listOpen(ws)).filter((o) => o.personId === kabir);
    assert.equal(open.length, 1);
    const opp = open[0];
    assert.equal(opp.lastMessageClearNo, false, "their last reply was assessed and was not a no");
    assert.equal(revivalScore(opp, "went_quiet_after_price", new Date()).score, 82);

    const consent = createPgConsentStore(client);
    const gate = createConsentGate({ store: consent });
    const gateway = createGateway({
      text: new SimulatorText(),
      purposes: { revival_draft: await loadPurpose("prompts", "revival_draft") },
      budget: { reserve: async () => true, adjust: async () => undefined },
      dailyTokenBudget: 1_000_000,
      record: async () => {},
      clockMs: () => 0,
    });
    const drafts = createDraftService({ gate, store: createPgDraftStore(client), people: createPgPersonDirectory(client), consent, senderIdentity: async () => "Sharma Educational Supplies", receiptLink: async () => "https://example.test/c/r/demo" });
    const engine = createRevivalEngine({ gateway, gate, drafts, people: createPgPersonDirectory(client) });
    const r = await engine.draftRevival(
      { opportunity: opp, stallReason: "went_quiet_after_price", channel: "email", reasonNow: "Our new term prices start next month.", facts: [], threadId: null, saidNo: false, isMinor: false, lastRevivedAt: null },
      { workspaceId: ws, clockOffsetDays: 0 },
    );
    assert.ok(r.ok, r.ok ? "" : r.reason);
    assert.equal(r.ok && r.draft.status, "waiting");

    // An inbound reply that was never assessed hides the deal (fail closed).
    await asRole(app, "ap_app", ws, (q) => q("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary) VALUES ($1::uuid, $2::uuid, 'email', 'inbound', now() - interval '100 days', 'Unassessed reply')", [ws, opp.personId]));
    const after = await createPgRevivalStore(client).listOpen(ws);
    assert.equal(after.find((o) => o.id === opp.id)?.lastMessageClearNo, true);
  } finally {
    await app.end();
  }
});
