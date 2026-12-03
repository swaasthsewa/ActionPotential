// CR-01 task 44.1 (original task 42.2) on Postgres: Guardian_Requests (migration 0032), the guardian's confirmation, the expiry,
// erasure, the demo purge, RLS isolation and a minor's Expo Mode capture. CR1-R46.1, CR1-R2.3, AC-R12.9, AC-R38.2 to AC-R38.9,
// AC-R25.4, AC-R26.3, AC-R40.6. Needs AP_TEST_DATABASE_URL (a disposable database: the ledger is append-only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { systemNow } from "../../src/platform/clock/index.ts";
import { fieldHash } from "../../src/modules/consent/receipt/index.ts";
import { MINOR_GATE_REASONS } from "../../src/modules/consent/gate/index.ts";
import { GuardianRequestError, guardianToken } from "../../src/modules/guardian/index.ts";
import { createPgGuardianStore, guardianPerson } from "../../src/modules/guardian/pg-store.ts";
import { confirmGuardian, guardianPageView, type GuardianPageDeps } from "../../src/views/guardian.ts";
import { createPgEventContextLoader, createPgPublicResolver, issueReceiptToken, loadBusiness, receiptById } from "../../src/views/public-store.ts";
import { captureHandlers, createPgCaptureStore } from "../../src/modules/capture/pg-store.ts";
import { CAPTURE_QUEUE } from "../../src/modules/capture/index.ts";
import type { CardRegion } from "../../src/modules/cards/index.ts";
import type { CardReader } from "../../src/modules/cards/reader.ts";
import type { Gateway } from "../../src/platform/ai-gateway/index.ts";
import { asRole, hasCode, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";
import { MASTER, newTrustWorkspace, openAppPool, tablesHolding, tenantTables, trustServices, type Workspace } from "./trust-pg-fixtures.ts";
import { callHandler } from "../../src/platform/jobs/index.ts";

type S = ReturnType<typeof trustServices>;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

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

const rows = async (client: TxClient, ws: string, sql: string, params: unknown[] = []): Promise<Row[]> =>
  withWorkspace(client, ws, async (tx) => ((await tx.query(sql, params)) as { rows: Row[] }).rows);

async function fairEvent(client: TxClient, ws: string, kind = "college_fair"): Promise<string> {
  const id = randomUUID();
  await withWorkspace(client, ws, (tx) =>
    tx.query("INSERT INTO events (id, workspace_id, name, kind, venue, notice_version, notice_text) VALUES ($1::uuid, $2::uuid, 'BrightFuture College Fair', $3, 'Pune', 'n1-fair', 'Notice')", [id, ws, kind]),
  );
  return id;
}

function pageDeps(s: S, app: Pool): GuardianPageDeps {
  return {
    resolver: createPgPublicResolver(app),
    store: createPgGuardianStore(s.client, { masterKey: MASTER }),
    business: (ws) => loadBusiness(s.client, ws),
    loadEvent: createPgEventContextLoader(s.client),
    person: (ws, id) => guardianPerson(s.client, ws, id),
    recorderFor: () => s.recorder,
    receipt: (ws, id) => receiptById(s.client, ws, id),
    issueReceiptToken: (ws, id, h) => issueReceiptToken(s.client, ws, id, h),
    tx: s.tx.runner,
    baseUrl: "https://app.example",
    masterKey: MASTER,
  };
}

/** A college fair student under 18 through the store, as the Visitor_Form's "no" makes them (AC-R38.2). */
async function minor(s: S, w: Workspace, event: string, name: string, contact = "kavita.patel@patel-family.example.com") {
  const store = createPgGuardianStore(s.client, { masterKey: MASTER });
  return s.tx.runner.run(w.ws, () => store.createMinor(w.ws, { name, eventId: event, contact: { kind: contact.includes("@") ? "email" : "phone", value: contact } }, w.ctx));
}

const confirm = (deps: GuardianPageDeps, token: string) => confirmGuardian(deps, token, { guardianName: "Kavita Patel", relation: "parent", agree: "yes", website: "" });

test("a Guardian_Request: the minor by name only, the contact with its salted hash, a hash-only token and masked audit rows", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const event = await fairEvent(s.client, w.ws);
    const made = await minor(s, w, event, "Aarav Patel");
    const [p] = await rows(s.client, w.ws, "SELECT display_name, minor_flag, organisation_id, status FROM people WHERE id = $1::uuid", [made.personId]);
    assert.deepEqual(p, { display_name: "Aarav Patel", minor_flag: true, organisation_id: null, status: "active" });
    assert.deepEqual(await rows(s.client, w.ws, "SELECT id FROM identities WHERE person_id = $1::uuid", [made.personId]), []);
    assert.deepEqual(await rows(s.client, w.ws, "SELECT id FROM consent_receipts WHERE person_id = $1::uuid", [made.personId]), []);
    const [g] = await rows(s.client, w.ws, "SELECT status, event_id, guardian_contact, guardian_contact_kind, guardian_contact_hash, guardian_contact_salt, expires_at - created_at AS valid FROM guardian_requests WHERE id = $1::uuid", [made.request.id]);
    assert.deepEqual([g?.status, g?.event_id, g?.guardian_contact, g?.guardian_contact_kind], ["pending", event, "kavita.patel@patel-family.example.com", "email"]);
    assert.equal((g?.valid as { days?: number })?.days, 14);
    const salt = g?.guardian_contact_salt as Buffer;
    assert.equal((g?.guardian_contact_hash as Buffer).toString("hex"), fieldHash(salt.toString("hex"), "kavita.patel@patel-family.example.com"));
    // The token: only its hash is stored, and resolve_public_token finds the request with the kind 'guardian' only.
    assert.equal(made.token, guardianToken(MASTER, w.ws, made.request.id).token);
    const resolve = async (kind: string) => (await app.query("SELECT workspace_id, target_id FROM resolve_public_token($1::bytea, $2)", [hashToken(made.token), kind])).rows;
    assert.deepEqual(await resolve("guardian"), [{ workspace_id: w.ws, target_id: made.request.id }]);
    assert.deepEqual(await resolve("receipt"), []);
    assert.equal((await tablesHolding(admin, ["public_tokens"], w.ws, made.token)).public_tokens, undefined, "the token itself is never stored");
    const audit = await rows(s.client, w.ws, "SELECT action, actor, after::text AS after FROM audit_log WHERE workspace_id = $1::uuid ORDER BY created_at, id", [w.ws]);
    assert.deepEqual(audit.map((a) => [a.action, a.actor]), [["person.create_from_visitor_form", `person:${made.personId}`], ["guardian_request.create", `person:${made.personId}`]]);
    assert.ok(audit.every((a) => !String(a.after).includes("kavita") && !String(a.after).includes("Aarav")), "no contact or name in the audit rows");
    // One pending request per person; a person who is not a minor gets none.
    const store = createPgGuardianStore(s.client, { masterKey: MASTER });
    await assert.rejects(store.create(w.ws, { personId: made.personId, eventId: null, contact: { kind: "phone", value: "+919999901055" }, actor: w.staff }, w.ctx), (e) => e instanceof GuardianRequestError && e.code === "pending");
    const adult = randomUUID();
    await withWorkspace(s.client, w.ws, (tx) => tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, 'Asha Rao')", [adult, w.ws]));
    await assert.rejects(store.create(w.ws, { personId: adult, eventId: null, contact: { kind: "phone", value: "+919999901055" }, actor: w.staff }, w.ctx), (e) => e instanceof GuardianRequestError && e.code === "not_minor");
  });
});

test("the guardian confirms: a guardian_link receipt on the ledger, the request confirmed once, and only an admissions follow-up allowed", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const event = await fairEvent(s.client, w.ws);
    const made = await minor(s, w, event, "Aarav Patel");
    const deps = pageDeps(s, app);
    assert.deepEqual(await s.gate.allow({ personId: made.personId, purpose: "follow_up", channel: "email" }, w.ctx), { allowed: false, reason: MINOR_GATE_REASONS.no_guardian });
    const r = await confirm(deps, made.token);
    assert.match(r.location, /\?receipt=[A-Za-z0-9_-]{22}$/);
    const [g] = await rows(s.client, w.ws, "SELECT status, receipt_id, guardian_name, guardian_relation, confirmed_at IS NOT NULL AS at FROM guardian_requests WHERE id = $1::uuid", [made.request.id]);
    assert.deepEqual([g?.status, g?.guardian_name, g?.guardian_relation, g?.at], ["confirmed", "Kavita Patel", "parent", true]);
    const [rc] = await rows(s.client, w.ws, "SELECT id, method, purpose, channel, basis, evidence_ref, guardian, field_hashes FROM consent_receipts WHERE person_id = $1::uuid", [made.personId]);
    assert.deepEqual([rc?.id, rc?.method, rc?.purpose, rc?.channel, rc?.basis, rc?.evidence_ref, rc?.guardian], [g?.receipt_id, "guardian_link", "follow_up", "email", "consent", `guardian_request:${made.request.id}`, null]);
    assert.deepEqual(Object.keys(rc?.field_hashes as object).sort(), ["guardian", "guardian_contact", "name"]);
    const verify = await s.verifier.verifyStored({ workspaceId: w.ws });
    assert.equal(verify.ok, true);
    // AC-R38.5: an admissions follow-up on the guardian's channel, and nothing else.
    const allow = (purpose: "follow_up" | "marketing_email" | "admissions_updates", channel: "email" | "whatsapp" = "email", use?: "revival") =>
      s.gate.allow({ personId: made.personId, purpose, channel, ...(use ? { use } : {}) }, w.ctx);
    assert.deepEqual(await allow("follow_up"), { allowed: true });
    assert.equal((await allow("follow_up", "whatsapp")).allowed, false);
    assert.deepEqual(await allow("follow_up", "email", "revival"), { allowed: false, reason: MINOR_GATE_REASONS.revival });
    assert.deepEqual(await allow("marketing_email"), { allowed: false, reason: MINOR_GATE_REASONS.purpose });
    assert.deepEqual(await allow("admissions_updates"), { allowed: false, reason: MINOR_GATE_REASONS.purpose });
    // The receipt link the redirect carries resolves to the new receipt.
    const receiptToken = new URL(`https://x${r.location}`).searchParams.get("receipt") ?? "";
    assert.deepEqual((await app.query("SELECT target_id FROM resolve_public_token($1::bytea, 'receipt')", [hashToken(receiptToken)])).rows, [{ target_id: g?.receipt_id }]);
    const view = await guardianPageView(deps, made.token, { receipt: receiptToken });
    assert.deepEqual([view.state, view.receipt?.by, view.receipt?.receiptLink], ["confirmed", "Kavita Patel, parent", `/c/r/${receiptToken}`]);
    // Confirming again records nothing.
    assert.equal((await confirm(deps, made.token)).location, `/c/g/${made.token}`);
    assert.equal((await rows(s.client, w.ws, "SELECT id FROM consent_receipts WHERE person_id = $1::uuid", [made.personId])).length, 1);
    const audit = await rows(s.client, w.ws, "SELECT action, actor FROM audit_log WHERE entity_id = $1", [made.request.id]);
    assert.deepEqual(audit.map((a) => a.action).sort(), ["guardian_request.confirm", "guardian_request.create"]);
  });
});

test("the request only moves forward: ap_app cannot reopen, rewrite the contact or delete it", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const made = await minor(s, w, await fairEvent(s.client, w.ws), "Aarav Patel");
    await confirm(pageDeps(s, app), made.token);
    const as = (sql: string) => asRole(admin, "ap_app", w.ws, (q) => q(sql, [made.request.id]));
    await assert.rejects(as("UPDATE guardian_requests SET status = 'pending', confirmed_at = NULL, receipt_id = NULL, guardian_relation = NULL, guardian_name = NULL WHERE id = $1::uuid"), hasCode("23000"));
    await assert.rejects(as("UPDATE guardian_requests SET guardian_name = 'Someone Else' WHERE id = $1::uuid"), hasCode("23000"));
    await assert.rejects(as("UPDATE guardian_requests SET guardian_contact = 'x@example.com' WHERE id = $1::uuid"), hasCode("42501"));
    await assert.rejects(as("DELETE FROM guardian_requests WHERE id = $1::uuid"), hasCode("42501"));
    // A pending request cannot be confirmed without its receipt.
    const other = await minor(s, w, await fairEvent(s.client, w.ws), "Diya Shah", "+91 99999 01056");
    await assert.rejects(asRole(admin, "ap_app", w.ws, (q) => q("UPDATE guardian_requests SET status = 'confirmed' WHERE id = $1::uuid", [other.request.id])), hasCode("23514"));
  });
});

test("an expired link is refused with the reason and the request is marked expired (AC-R38.9)", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const made = await minor(s, w, await fairEvent(s.client, w.ws), "Aarav Patel");
    await admin.query("UPDATE guardian_requests SET created_at = created_at - interval '15 days', expires_at = expires_at - interval '15 days' WHERE id = $1::uuid", [made.request.id]);
    const deps = pageDeps(s, app);
    // The staff view already reads it as expired before anyone opens the link.
    assert.equal((await deps.store.get(w.ws, made.request.id))?.status, "pending");
    assert.deepEqual([...(await createPgGuardianStore(s.client, { masterKey: MASTER }).statusFor(w.ws, [made.personId], w.ctx))], [[made.personId, "expired"]]);
    const view = await guardianPageView(deps, made.token);
    assert.equal(view.state, "expired");
    assert.match(view.message, /valid for 14 days and expired on/);
    assert.equal((await deps.store.get(w.ws, made.request.id))?.status, "expired");
    assert.deepEqual((await rows(s.client, w.ws, "SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY created_at, id", [made.request.id])).map((a) => a.action), ["guardian_request.create", "guardian_request.expire"]);
    assert.equal((await confirm(deps, made.token)).location, `/c/g/${made.token}`);
    assert.deepEqual(await rows(s.client, w.ws, "SELECT id FROM consent_receipts WHERE person_id = $1::uuid", [made.personId]), []);
    // Staff can make a new link after the expiry.
    const again = await createPgGuardianStore(s.client, { masterKey: MASTER }).create(w.ws, { personId: made.personId, eventId: null, contact: { kind: "phone", value: "+919999901055" }, actor: w.staff }, w.ctx);
    assert.equal(again.request.status, "pending");
  });
});

test("erase_person removes the guardian's contact and name and ends a waiting request; the hashes and the receipt stay (AC-R26.3)", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const event = await fairEvent(s.client, w.ws);
    const done = await minor(s, w, event, "Aarav Patel", "kavita.patel@patel-family.example.com");
    await confirm(pageDeps(s, app), done.token);
    const waiting = await minor(s, w, event, "Diya Shah", "+91 99999 01057");
    for (const m of [done, waiting]) await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, m.personId, w.owner);
    const g = await rows(s.client, w.ws, "SELECT id, status, guardian_contact, guardian_contact_salt, guardian_name, guardian_relation, octet_length(guardian_contact_hash) AS h FROM guardian_requests WHERE workspace_id = $1::uuid ORDER BY created_at", [w.ws]);
    assert.deepEqual(g.map((r) => [r.status, r.guardian_contact, r.guardian_contact_salt, r.guardian_name, r.guardian_relation, r.h]), [
      ["confirmed", null, null, null, "parent", 32],
      ["expired", null, null, null, null, 32],
    ]);
    const tables = await tenantTables(admin);
    for (const needle of ["kavita.patel@patel-family.example.com", "+919999901057", "Kavita Patel", "Aarav Patel", "Diya Shah"]) {
      assert.deepEqual(await tablesHolding(admin, tables, w.ws, needle), {}, needle);
    }
    assert.equal((await s.verifier.verifyStored({ workspaceId: w.ws })).ok, true);
    const view = await guardianPageView(pageDeps(s, app), waiting.token);
    assert.equal(view.state, "closed", "an erased student's link can no longer be answered");
  });
});

test("the demo purge deletes an expired copy's guardian requests with everything else", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { demo: "expired" });
    const made = await minor(s, w, await fairEvent(s.client, w.ws), "Aarav Patel");
    await confirm(pageDeps(s, app), made.token);
    await asRole(admin, "ap_app", w.ws, (q) => q("SELECT purge_demo_workspace($1::uuid)", [w.ws]));
    for (const t of await tenantTables(admin)) {
      assert.equal(Number((await admin.query(`SELECT count(*)::int AS n FROM public."${t}" WHERE workspace_id = $1::uuid`, [w.ws])).rows[0]?.n), 0, t);
    }
  });
});

test("RLS keeps each workspace's guardian requests to itself", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const a = await newTrustWorkspace(s.client);
    const b = await newTrustWorkspace(s.client);
    const made = await minor(s, a, await fairEvent(s.client, a.ws), "Aarav Patel");
    assert.deepEqual(await rows(s.client, b.ws, "SELECT id FROM guardian_requests WHERE id = $1::uuid", [made.request.id]), []);
    assert.equal(await createPgGuardianStore(s.client, { masterKey: MASTER }).get(b.ws, made.request.id), null);
    await assert.rejects(
      asRole(admin, "ap_app", b.ws, (q) =>
        q("INSERT INTO guardian_requests (workspace_id, person_id, created_at, expires_at, created_by, guardian_contact_kind, guardian_contact_hash) VALUES ($1::uuid, $2::uuid, now(), now() + interval '14 days', 'x', 'email', $3)", [a.ws, made.personId, randomBytes(32)]),
      ),
      hasCode("42501"),
    );
    const none = await asRole(admin, "ap_app", null, (q) => q("SELECT count(*)::int AS n FROM guardian_requests"));
    assert.equal(none.rows[0]?.n, 0, "no rows without a workspace in scope");
    // The confirmation through another workspace's link is impossible: the token resolves to its own workspace only.
    const forged = guardianToken(MASTER, b.ws, made.request.id).token;
    assert.equal((await guardianPageView(pageDeps(s, app), forged)).state, "invalid");
  });
});

test("Expo Mode at a college fair: the age answer is required, and a minor's capture keeps the name and makes the request (AC-R38.6)", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const fair = await fairEvent(s.client, w.ws);
    const expo = await fairEvent(s.client, w.ws, "trade_show");
    const store = createPgCaptureStore(s.client);
    const base = { tag: "warm" as const, agreement: "not_asked" as const, note: null, capturedAt: systemNow().toISOString(), startedAt: null, savedAt: null, image: PNG, imageType: "png" as const, source: "card_photo" as const, badge: null, audio: null, audioType: null };
    const id = () => randomUUID().replace(/-/g, "");
    assert.deepEqual(await store.upsert(w.ws, w.staff, { ...base, clientCaptureId: id(), eventId: fair, adult: null, guardianContact: null }), { needsAge: true });
    const other = await store.upsert(w.ws, w.staff, { ...base, clientCaptureId: id(), eventId: expo, adult: false, guardianContact: "+919999901058" });
    assert.ok("id" in other);
    if (!("id" in other)) return;
    assert.deepEqual(await rows(s.client, w.ws, "SELECT adult, guardian_contact FROM captures WHERE id = $1::uuid", [other.id]), [{ adult: null, guardian_contact: null }], "never kept outside a college fair");
    const made = await store.upsert(w.ws, w.staff, { ...base, clientCaptureId: id(), eventId: fair, adult: false, guardianContact: "+919999901058" });
    assert.ok("id" in made);
    if (!("id" in made)) return;
    // The capture job: the card names a student and carries their contact; only the name is kept.
    const box = { x: 0, y: 0, width: 1, height: 0.25 };
    const regions: CardRegion[] = [{ id: "r0", text: "Ishaan Rao", box }, { id: "r1", text: "ishaan.rao@example.com", box }, { id: "r2", text: "+91 99999 01059", box }];
    const reader: CardReader = { read: async () => ({ ok: true, regions, simulated: true, unreadable: false }) };
    const run = async () => ({ fields: [{ name: "name", value: "Ishaan Rao", region: "r0", confidence: 0.95 }, { name: "email", value: "ishaan.rao@example.com", region: "r1", confidence: 0.95 }, { name: "phone", value: "+91 99999 01059", region: "r2", confidence: 0.95 }] });
    const handle = captureHandlers({ client: s.client, gateway: { run: run as unknown as Gateway["run"] }, masterKey: MASTER, reader, appBaseUrl: "https://app.example" })[CAPTURE_QUEUE];
    await callHandler(handle, { id: randomUUID(), workspaceId: w.ws, queue: CAPTURE_QUEUE, payload: { captureId: made.id, clockOffsetDays: 0 }, idempotencyKey: `${CAPTURE_QUEUE}:${made.id}`, attempts: 1, leaseToken: randomUUID() }, s.client);
    const [c] = await rows(s.client, w.ws, "SELECT status, person_id, image IS NULL AS no_photo, card IS NULL AS no_card, guardian_contact, fields FROM captures WHERE id = $1::uuid", [made.id]);
    assert.deepEqual([c?.status, c?.no_photo, c?.no_card, c?.guardian_contact], ["done", true, true, null]);
    assert.deepEqual(Object.keys(c?.fields as object).sort(), ["guardian", "minor", "name"]);
    const person = String(c?.person_id);
    assert.deepEqual(await rows(s.client, w.ws, "SELECT display_name, minor_flag FROM people WHERE id = $1::uuid", [person]), [{ display_name: "Ishaan Rao", minor_flag: true }]);
    assert.deepEqual(await rows(s.client, w.ws, "SELECT id FROM identities WHERE person_id = $1::uuid", [person]), []);
    assert.deepEqual(await rows(s.client, w.ws, "SELECT id FROM consent_receipts WHERE person_id = $1::uuid", [person]), []);
    assert.deepEqual(await rows(s.client, w.ws, "SELECT status, event_id, guardian_contact, created_by FROM guardian_requests WHERE person_id = $1::uuid", [person]), [{ status: "pending", event_id: fair, guardian_contact: "+919999901058", created_by: w.staff }]);
    // A retried job finds the capture done and makes no second person.
    await callHandler(handle, { id: randomUUID(), workspaceId: w.ws, queue: CAPTURE_QUEUE, payload: { captureId: made.id, clockOffsetDays: 0 }, idempotencyKey: `${CAPTURE_QUEUE}:${made.id}`, attempts: 2, leaseToken: randomUUID() }, s.client);
    assert.equal((await rows(s.client, w.ws, "SELECT id FROM people WHERE display_name = 'Ishaan Rao'")).length, 1);
  });
});
