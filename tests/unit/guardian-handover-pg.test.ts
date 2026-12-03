// CR-02 W2-F3 on Postgres (migration 0041; CR2-R25.1, CR2-R25.2, CR2-P5, CR2-P6; decision D4 = A): when a guardian confirms,
// the guardian's own contact is stored sealed on the request with its channel, an admissions_updates draft (origin guardian)
// waits on the desk addressed to that contact, the hand-over link opens the guardian's mail or WhatsApp, revival stays
// blocked, the minor's own contact is never stored by any of it, withdrawal blocks the draft, erasure clears the sealed
// contact, and the ledger still verifies. Needs AP_TEST_DATABASE_URL (a disposable database: the ledger is append-only).
//
// composeDraft's origin "guardian" needs zone ZB's requested change (compose.ts and DraftService.decide pass use "guardian"
// to the Consent_Gate for that origin). Until Z0 applies it, this test builds the composer from ZB's createComposer and
// createDraftService with a gate that adds use "guardian", which is exactly what that change does for this origin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { newToken } from "../../src/platform/security/tokens.ts";
import { createConsentGate, MINOR_GATE_REASONS, type ConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createPgGuardianStore, guardianPerson } from "../../src/modules/guardian/pg-store.ts";
import { guardianHandoverContact, guardianHandoverLink, openHandover } from "../../src/modules/guardian/handover.ts";
import { confirmGuardian, GUARDIAN_UPDATE_DRAFT, guardianUpdateAction, type GuardianPageDeps } from "../../src/views/guardian.ts";
import { submitVisitor, withdrawAction, type ReceiptDeps } from "../../src/views/public-consent.ts";
import { createPgEventContextLoader, createPgPersonWriter, createPgPublicResolver, issueReceiptToken, loadBusiness, receiptById } from "../../src/views/public-store.ts";
import { createDraftService, createWithdrawalService } from "../../src/modules/drafts/index.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { createComposer } from "../../src/modules/drafts/compose.ts";
import { lastInboundClearNo } from "../../src/modules/drafts/compose-pg.ts";
import { createPgPersonDirectory } from "../../src/modules/identity/pg-store.ts";
import { createPgAuditWriter } from "../../src/platform/audit/index.ts";
import { asRole, hasCode, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";
import { ledgerState, MASTER, newTrustWorkspace, openAppPool, tablesHolding, tenantTables, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

type S = ReturnType<typeof trustServices>;
const NO_OWN = { phones: [], emails: [], gstins: [], skus: [] };
const GUARDIAN_EMAIL = "kavita.patel@patel-family.example.com";
const GUARDIAN_PHONE = "+919999901063";
/** A phone the student types for themselves: it must never be stored anywhere (CR2-P5). */
const MINOR_OWN_PHONE = "+919999901064";

const rows = async (client: TxClient, ws: string, sql: string, params: unknown[] = []): Promise<Row[]> =>
  withWorkspace(client, ws, async (tx) => ((await tx.query(sql, params)) as { rows: Row[] }).rows);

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

async function fairEvent(client: TxClient, ws: string): Promise<string> {
  const id = randomUUID();
  await withWorkspace(client, ws, (tx) =>
    tx.query("INSERT INTO events (id, workspace_id, name, kind, venue, notice_version, notice_text) VALUES ($1::uuid, $2::uuid, 'BrightFuture College Fair', 'college_fair', 'Pune', 'n1-fair', 'Notice')", [id, ws]),
  );
  return id;
}

/** composeDraft for origin guardian as ZB's requested change makes it: the gate is asked with use "guardian". */
function guardianComposer(s: S) {
  const gate: ConsentGate = { allow: (c, ctx) => s.gate.allow({ ...c, use: c.use ?? "guardian" }, ctx) };
  const people = createPgPersonDirectory(s.client);
  const drafts = createDraftService({
    gate,
    store: createPgDraftStore(s.client),
    people,
    consent: s.consent,
    ownIdentifiers: async () => NO_OWN,
    senderIdentity: async (ctx) => (await loadBusiness(s.client, ctx.workspaceId))?.name ?? "Our team",
    receiptLink: async (ctx, personId) => {
      const receipts = await s.consent.receiptsForPerson(ctx.workspaceId, personId);
      const last = receipts[receipts.length - 1];
      if (!last) throw new Error("no receipt for this person");
      const t = newToken();
      await issueReceiptToken(s.client, ctx.workspaceId, last.id, t.hash);
      return `https://app.example/c/r/${t.token}`;
    },
  });
  return { drafts, compose: createComposer({ drafts, gate, people, ownIdentifiers: async () => NO_OWN, saidNo: (ws, p) => lastInboundClearNo(s.client, ws, p) }) };
}

function pageDeps(s: S, app: Pool, compose: GuardianPageDeps["compose"]): GuardianPageDeps {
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
    ...(compose ? { compose } : {}),
  };
}

async function minor(s: S, w: Workspace, event: string, contact: string) {
  const store = createPgGuardianStore(s.client, { masterKey: MASTER });
  return s.tx.runner.run(w.ws, () => store.createMinor(w.ws, { name: "Aarav Student", eventId: event, contact: contact.includes("@") ? { kind: "email", value: contact } : { kind: "phone", value: contact } }, w.ctx));
}

const confirm = (deps: GuardianPageDeps, token: string) => confirmGuardian(deps, token, { guardianName: "Kavita Patel", relation: "parent", agree: "yes", website: "" });

test("a guardian's confirmation stores their sealed contact and leaves an admissions_updates draft to them on the desk (CR2-R25.1)", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { name: "BrightFuture Admissions" });
    const made = await minor(s, w, await fairEvent(s.client, w.ws), GUARDIAN_EMAIL);
    const g = guardianComposer(s);
    const r = await confirm(pageDeps(s, app, { draft: g.compose }), made.token);
    assert.match(r.location, /\?receipt=/);
    const [req] = await rows(s.client, w.ws, "SELECT status, handover_channel, handover_value_enc FROM guardian_requests WHERE id = $1::uuid", [made.request.id]);
    assert.deepEqual([req?.status, req?.handover_channel], ["confirmed", "email"]);
    const box = String(req?.handover_value_enc);
    assert.ok(box.startsWith("v1.") && !box.includes("kavita"), "stored sealed");
    assert.deepEqual(openHandover(MASTER, w.ws, made.request.id, box), { kind: "email", value: GUARDIAN_EMAIL });
    // One waiting admissions_updates draft, origin guardian, for the minor's record and addressed to the guardian.
    const drafts = await rows(s.client, w.ws, "SELECT id, purpose, channel, origin, status, evidence_refs->>'subject' AS subject, body FROM drafts WHERE person_id = $1::uuid", [made.personId]);
    assert.deepEqual(drafts.map((d) => [d.purpose, d.channel, d.origin, d.status, d.subject]), [["admissions_updates", "email", "guardian", "waiting", GUARDIAN_UPDATE_DRAFT.subject]]);
    assert.ok(String(drafts[0]?.body).startsWith(GUARDIAN_UPDATE_DRAFT.body));
    assert.match(String(drafts[0]?.body), /To stop further messages, open your receipt and withdraw: https:\/\/app\.example\/c\/r\//);
    // Hand-over: the guardian's own contact, never the minor's (ZB builds the link this way for origin guardian).
    const target = await guardianHandoverContact(s.client, MASTER, w.ws, made.personId);
    assert.deepEqual(target, { requestId: made.request.id, channel: "email", contact: { kind: "email", value: GUARDIAN_EMAIL } });
    const approved = await g.drafts.approve(String(drafts[0]?.id), w.owner, w.ctx);
    assert.equal(approved.ok, true);
    const link = guardianHandoverLink(target!, { channel: "email", body: approved.draft.body, subject: approved.draft.subject });
    assert.ok(link.startsWith(`mailto:${GUARDIAN_EMAIL}?subject=Admissions%20updates&body=`));
    // The audit rows hold the channel only, never the contact (CR1-R3.3).
    const audit = await rows(s.client, w.ws, "SELECT after::text AS after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'guardian_request.confirm'", [w.ws]);
    assert.match(String(audit[0]?.after), /"handover_channel": "email"/);
    assert.ok(!String(audit[0]?.after).includes("kavita"));
    // Revival stays blocked, and a draft that is not addressed to the guardian is refused admissions_updates.
    assert.deepEqual(await s.gate.allow({ personId: made.personId, purpose: "follow_up", channel: "email", use: "revival" }, w.ctx), { allowed: false, reason: MINOR_GATE_REASONS.revival });
    assert.deepEqual(await s.gate.allow({ personId: made.personId, purpose: "admissions_updates", channel: "email" }, w.ctx), { allowed: false, reason: MINOR_GATE_REASONS.purpose });
    assert.equal((await s.verifier.verifyStored({ workspaceId: w.ws })).ok, true, "the ledger still verifies (CR2-P6)");
  });
});

test("a phone guardian gets a WhatsApp draft, and the staff button makes one more only when none waits", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const made = await minor(s, w, await fairEvent(s.client, w.ws), GUARDIAN_PHONE);
    const g = guardianComposer(s);
    await confirm(pageDeps(s, app, { draft: g.compose }), made.token);
    const target = await guardianHandoverContact(s.client, MASTER, w.ws, made.personId);
    assert.deepEqual([target?.channel, target?.contact], ["whatsapp", { kind: "phone", value: GUARDIAN_PHONE }]);
    const [d] = await rows(s.client, w.ws, "SELECT id, channel, evidence_refs->>'subject' AS subject, body FROM drafts WHERE person_id = $1::uuid", [made.personId]);
    assert.deepEqual([d?.channel, d?.subject], ["whatsapp", null]);
    const wa = new URL(guardianHandoverLink(target!, { channel: "whatsapp", body: String(d?.body), subject: null }));
    assert.equal(`${wa.origin}${wa.pathname}`, "https://wa.me/919999901063");
    const deps = {
      store: createPgGuardianStore(s.client, { masterKey: MASTER }),
      ctx: async () => w.ctx,
      compose: { draft: g.compose },
      existing: (ws: string, id: string) => createPgDraftStore(s.client).forPerson(ws, id),
    };
    const session = { workspaceId: w.ws, memberId: w.staff };
    assert.match((await guardianUpdateAction(deps, session, made.personId)).location, /guardian_update=kept/);
    await g.drafts.skip(String(d?.id), w.ctx);
    assert.match((await guardianUpdateAction(deps, session, made.personId)).location, /guardian_update=made/);
    const now = await rows(s.client, w.ws, "SELECT status, origin, purpose FROM drafts WHERE person_id = $1::uuid ORDER BY created_at, id", [made.personId]);
    assert.deepEqual(now.map((x) => [x.status, x.origin, x.purpose]), [["skipped", "guardian", "admissions_updates"], ["waiting", "guardian", "admissions_updates"]]);
    const audit = await rows(s.client, w.ws, "SELECT actor FROM audit_log WHERE workspace_id = $1::uuid AND action = 'draft.create' ORDER BY created_at, id", [w.ws]);
    assert.deepEqual(audit.map((a) => a.actor), [`guardian:${made.request.id}`, w.staff]);
  });
});

test("the database keeps the hand-over contact to the confirmation: written once, matching the contact's kind, never on a pending request", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const event = await fairEvent(s.client, w.ws);
    const pending = await minor(s, w, event, GUARDIAN_EMAIL);
    const box = ["v1", "aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbb", "cccc"].join(".");
    await assert.rejects(
      asRole(admin, "ap_app", w.ws, (q) => q("UPDATE guardian_requests SET handover_channel = 'email', handover_value_enc = $2 WHERE id = $1::uuid", [pending.request.id, box])),
      (e: unknown) => hasCode("23000")(e) || hasCode("23514")(e),
      "a pending request holds no hand-over contact",
    );
    const confirmed = await minor(s, w, await fairEvent(s.client, w.ws), "+919999901065");
    await confirm(pageDeps(s, app, undefined), confirmed.token);
    await assert.rejects(
      asRole(admin, "ap_app", w.ws, (q) => q("UPDATE guardian_requests SET handover_value_enc = $2 WHERE id = $1::uuid", [confirmed.request.id, box])),
      hasCode("23000"),
      "written once, with the confirmation",
    );
    await assert.rejects(
      asRole(admin, "ap_app", w.ws, (q) => q("UPDATE guardian_requests SET handover_channel = 'email' WHERE id = $1::uuid", [confirmed.request.id])),
      (e: unknown) => hasCode("23514")(e) || hasCode("23000")(e),
      "the channel follows the contact's kind",
    );
    // Another workspace cannot read it (forced RLS).
    const other = await newTrustWorkspace(s.client);
    assert.deepEqual(await rows(s.client, other.ws, "SELECT id FROM guardian_requests WHERE id = $1::uuid", [confirmed.request.id]), []);
    assert.equal(await guardianHandoverContact(s.client, MASTER, other.ws, confirmed.personId), null);
  });
});

test("CR2-P5: the minor's own contact is never stored, and the guardian draft and its hand-over name only the guardian", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const event = await fairEvent(s.client, w.ws);
    // The student tries to give their own phone on the under-18 form: refused, nothing stored.
    const ec = await createPgEventContextLoader(s.client)(w.ws, event);
    assert.ok(ec);
    const refused = await submitVisitor(
      {
        resolver: { resolve: async () => ({ workspaceId: w.ws, targetId: event }) },
        loadEvent: createPgEventContextLoader(s.client),
        people: createPgPersonWriter(s.client),
        recorderFor: () => s.recorder,
        issueReceiptToken: (ws, id, h) => issueReceiptToken(s.client, ws, id, h),
        guardian: createPgGuardianStore(s.client, { masterKey: MASTER }),
        tx: s.tx.runner,
        powSecret: "pow-not-checked-here",
        nowMs: () => 0,
      },
      "x".repeat(22),
      { name: "Aarav Student", age: "minor", phone: MINOR_OWN_PHONE, guardianContact: GUARDIAN_EMAIL, website: "" },
    );
    assert.equal(refused.ok, false);
    const made = await minor(s, w, event, GUARDIAN_EMAIL);
    const g = guardianComposer(s);
    await confirm(pageDeps(s, app, { draft: g.compose }), made.token);
    const tables = await tenantTables(admin);
    assert.ok(tables.includes("capture_handshake_tokens") && tables.includes("guardian_requests"));
    assert.deepEqual(await tablesHolding(admin, tables, w.ws, MINOR_OWN_PHONE), {}, "the minor's own phone is nowhere");
    assert.deepEqual(await tablesHolding(admin, tables, w.ws, MINOR_OWN_PHONE.slice(1)), {});
    assert.deepEqual(await rows(s.client, w.ws, "SELECT id FROM identities WHERE person_id = $1::uuid", [made.personId]), [], "no identity of the minor");
    const people = await createPgPersonDirectory(s.client).get(w.ws, made.personId);
    assert.deepEqual([people?.phoneE164, people?.email], [null, null]);
    // The draft names no contact at all; only its hand-over target, the guardian's sealed contact, does.
    const [d] = await rows(s.client, w.ws, "SELECT body FROM drafts WHERE person_id = $1::uuid", [made.personId]);
    assert.ok(d && !String(d.body).includes(GUARDIAN_EMAIL) && !String(d.body).includes(MINOR_OWN_PHONE.slice(3)), "the stored draft text holds no contact");
    assert.equal((await guardianHandoverContact(s.client, MASTER, w.ws, made.personId))?.contact.value, GUARDIAN_EMAIL);
  });
});

test("withdrawing the guardian's receipt blocks the waiting guardian draft, and erasure clears the sealed contact (CR2-R25.2, CR2-P6)", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const made = await minor(s, w, await fairEvent(s.client, w.ws), GUARDIAN_EMAIL);
    const g = guardianComposer(s);
    const r = await confirm(pageDeps(s, app, { draft: g.compose }), made.token);
    const receiptToken = new URL(`https://x${r.location}`).searchParams.get("receipt") ?? "";
    const consent = s.consent;
    const receiptDeps: ReceiptDeps = {
      resolver: createPgPublicResolver(app),
      consent,
      receiptById: (ws, id) => receiptById(s.client, ws, id),
      business: (ws) => loadBusiness(s.client, ws),
      loadEvent: createPgEventContextLoader(s.client),
      withdrawal: createWithdrawalService({ recorder: s.recorder, consent, store: createPgDraftStore(s.client), people: createPgPersonDirectory(s.client), tx: s.tx.runner, audit: createPgAuditWriter(s.client) }),
    };
    const [receipt] = await consent.receiptsForPerson(w.ws, made.personId);
    const before = await ledgerState(s.client, w.ws);
    const out = await withdrawAction(receiptDeps, receiptToken, "", receipt?.id);
    assert.equal(out.ok, true);
    const drafts = await rows(s.client, w.ws, "SELECT status, blocked_reason FROM drafts WHERE person_id = $1::uuid", [made.personId]);
    assert.deepEqual(drafts.map((d) => d.status), ["blocked"], "the waiting guardian draft is blocked at once");
    const after = await ledgerState(s.client, w.ws);
    assert.equal(after.events, before.events + 1, "one withdrawn event; admissions_updates had no receipt to withdraw");
    assert.equal(after.receipts, before.receipts);
    assert.deepEqual(await createConsentGate({ store: consent }).allow({ personId: made.personId, purpose: "admissions_updates", channel: "email", use: "guardian" }, w.ctx), { allowed: false, reason: "consent was withdrawn for this purpose" });
    assert.equal((await s.verifier.verifyStored({ workspaceId: w.ws })).ok, true, "the ledger still verifies (CR2-P6)");
    // Erasure clears the sealed contact and its channel, so nothing can be handed over to the guardian any more.
    await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, made.personId, w.owner);
    const [req] = await rows(s.client, w.ws, "SELECT handover_channel, handover_value_enc, guardian_contact FROM guardian_requests WHERE id = $1::uuid", [made.request.id]);
    assert.deepEqual(req, { handover_channel: null, handover_value_enc: null, guardian_contact: null });
    assert.equal(await guardianHandoverContact(s.client, MASTER, w.ws, made.personId), null);
    assert.deepEqual(await tablesHolding(admin, await tenantTables(admin), w.ws, GUARDIAN_EMAIL), {});
    assert.equal((await s.verifier.verifyStored({ workspaceId: w.ws })).ok, true);
  });
});
