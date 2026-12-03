// CR-02 W2-E7 on Postgres (CR2-R23.1, CR2-R23.2, CR2-P6; design "Handshake QR"): the Expo Mode side of the booth handshake.
// issueCaptureHandshake makes one token per capture, in the capture's workspace transaction, only for the member who captured
// it, never for a minor's or an asked capture, with one audit row that holds no token; two taps at once still make one.
// handshakeStatus follows the token (waiting, answered, expired). finishCapture keeps a person the handshake linked before the
// card was read (COALESCE). captureVisitorAnswer gives the card page the visitor's receipts and visitor_qr drafts.
// Needs AP_TEST_DATABASE_URL (a disposable database: the ledger is append-only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { issueChallenge, leadingZeroBits, POW_BITS } from "../../src/platform/security/pow.ts";
import { captureVisitorAnswer, handshakeStatus, issueCaptureHandshake } from "../../src/modules/capture/handshake-pg.ts";
import { finishCapture } from "../../src/modules/capture/pg-store.ts";
import { handshakePath } from "../../src/modules/consent/handshake.ts";
import { submitVisitor, visitorFormView, type VisitorDeps } from "../../src/views/public-consent.ts";
import { createPgEventContextLoader, createPgHandshake, createPgPersonWriter, createPgPublicResolver, issueReceiptToken } from "../../src/views/public-store.ts";
import { eventToken } from "../../src/views/events.ts";
import { createPgComposer } from "../../src/modules/drafts/compose-pg.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { visitorAnswerView } from "../../src/views/capture-visitor-answer.ts";
import { openPool, skip, type Pool, type Row } from "./pg-helpers.ts";
import { MASTER, newTrustWorkspace, openAppPool, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

type S = ReturnType<typeof trustServices>;
const POW_KEY = ["pow", "key", "for", "tests"].join("-");
const NOW = Date.parse("2026-12-02T08:00:00.000Z");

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

/** A trade show with its Booth_QR token and one capture by the staff member, not asked unless told otherwise. */
async function booth(s: S, w: Workspace, opts: { agreement?: string; adult?: boolean | null; status?: string } = {}) {
  const event = randomUUID();
  const capture = randomUUID();
  const clientId = `hs${capture.replace(/-/g, "")}`;
  await withWorkspace(s.client, w.ws, async (tx) => {
    await tx.query("INSERT INTO events (id, workspace_id, name, kind, notice_version, notice_text) VALUES ($1::uuid, $2::uuid, 'Pune Trade Show', 'trade_show', 'n1', 'Notice')", [event, w.ws]);
    await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'visitor_form', $3::uuid)", [w.ws, eventToken(MASTER, w.ws, event).hash, event]);
    await tx.query(
      "INSERT INTO captures (id, workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, status, adult) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, now(), 'warm', $6, $7, $8)",
      [capture, w.ws, event, clientId, w.staff, opts.agreement ?? "not_asked", opts.status ?? "synced", opts.adult ?? null],
    );
  });
  return { event, capture, clientId, formToken: eventToken(MASTER, w.ws, event).token };
}

function solve(challenge: string): string {
  for (let i = 0; ; i++) {
    if (leadingZeroBits(createHash("sha256").update(`${challenge}:${i}`).digest()) >= POW_BITS) return String(i);
  }
}
const filled = (over: Record<string, unknown> = {}) => {
  const challenge = issueChallenge(POW_KEY, NOW);
  return { name: "Asha Visitor", email: "asha.visitor@example.com", phone: "+91 99999 01091", organisation: "", website: "", powChallenge: challenge, powNonce: solve(challenge), ticked: ["follow_up"], ...over };
};

function visitorDeps(s: S, app: Pool): VisitorDeps {
  return {
    resolver: createPgPublicResolver(app),
    loadEvent: createPgEventContextLoader(s.client),
    people: createPgPersonWriter(s.client),
    recorderFor: () => s.recorder,
    issueReceiptToken: (ws, id, h) => issueReceiptToken(s.client, ws, id, h),
    handshake: createPgHandshake(s.client),
    compose: {
      draft: createPgComposer({ client: s.client, appBaseUrl: "https://app.example" }),
      existing: (ws, personId) => createPgDraftStore(s.client).forPerson(ws, personId),
    },
    tx: s.tx.runner,
    powSecret: POW_KEY,
    nowMs: () => NOW,
  };
}

const finish = (s: S, w: Workspace, capture: string, personId: string | null) =>
  withWorkspace(s.client, w.ws, (tx) => finishCapture(tx, w.ws, capture, { status: "done", fields: {}, personId, simulated: true, card: null }));

async function person(s: S, w: Workspace, name: string): Promise<string> {
  const id = randomUUID();
  await withWorkspace(s.client, w.ws, (tx) => tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3)", [id, w.ws, name]));
  return id;
}

test("one token per capture, for the member who captured it, in the capture's workspace transaction, with an audit row that holds no token", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const b = await booth(s, w);
    // Not the member who captured it, an unknown client id, a malformed one: nothing is issued.
    assert.deepEqual(await issueCaptureHandshake(s.client, w.ctx, w.owner, b.clientId), { ok: false, code: "not_found" });
    assert.deepEqual(await issueCaptureHandshake(s.client, w.ctx, w.staff, "hsunknown00000000"), { ok: false, code: "not_found" });
    assert.deepEqual(await issueCaptureHandshake(s.client, w.ctx, w.staff, "bad id; drop"), { ok: false, code: "not_found" });
    assert.equal(await handshakeStatus(s.client, w.ws, w.staff, b.clientId), "none");

    const r = await issueCaptureHandshake(s.client, w.ctx, w.staff, b.clientId);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.captureId, b.capture);
    assert.equal(r.eventId, b.event);
    assert.match(r.token, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(Math.abs(r.expiresAt.getTime() - Date.now() - 30 * 60_000) < 120_000, "30 minutes");
    assert.equal(handshakePath(b.formToken, r.token), `/c/e/${b.formToken}?capture=${r.token}`);
    const stored = await rows(s.client, w.ws, "SELECT token_hash, used_at FROM capture_handshake_tokens WHERE capture_id = $1::uuid", [b.capture]);
    assert.equal(stored.length, 1);
    assert.ok((stored[0]?.token_hash as Buffer).equals(hashToken(r.token)), "only the hash is stored");
    const audit = await rows(s.client, w.ws, "SELECT actor, before, after::text AS after FROM audit_log WHERE action = 'capture.handshake_issue' AND entity_id = $1", [b.capture]);
    assert.equal(audit.length, 1);
    assert.equal(audit[0]?.actor, w.staff);
    assert.ok(!String(audit[0]?.after).includes(r.token), "the token stays out of the audit row");
    assert.match(String(audit[0]?.after), /expires_at/);
    assert.equal(await handshakeStatus(s.client, w.ws, w.staff, b.clientId), "waiting");
    assert.equal(await handshakeStatus(s.client, w.ws, w.owner, b.clientId), "none", "another member reads nothing");

    // Once per capture: a second ask is refused and stores nothing.
    assert.deepEqual(await issueCaptureHandshake(s.client, w.ctx, w.staff, b.clientId), { ok: false, code: "issued" });
    assert.equal((await rows(s.client, w.ws, "SELECT id FROM capture_handshake_tokens WHERE capture_id = $1::uuid", [b.capture])).length, 1);

    // Two taps at once: the capture's row lock lets exactly one through.
    const c = await booth(s, w);
    const both = await Promise.all([issueCaptureHandshake(s.client, w.ctx, w.staff, c.clientId), issueCaptureHandshake(s.client, w.ctx, w.staff, c.clientId)]);
    assert.deepEqual(both.map((x) => (x.ok ? "ok" : x.code)).sort(), ["issued", "ok"]);
    assert.equal((await rows(s.client, w.ws, "SELECT id FROM capture_handshake_tokens WHERE capture_id = $1::uuid", [c.capture])).length, 1);

    // Another workspace cannot reach the capture.
    const other = await newTrustWorkspace(s.client);
    assert.deepEqual(await issueCaptureHandshake(s.client, other.ctx, w.staff, c.clientId), { ok: false, code: "not_found" });
  });
});

test("no token for a minor's capture or an asked one; the status follows the token to answered or expired", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const young = await booth(s, w, { adult: false });
    assert.deepEqual(await issueCaptureHandshake(s.client, w.ctx, w.staff, young.clientId), { ok: false, code: "minor" });
    const asked = await booth(s, w, { agreement: "card_given" });
    assert.deepEqual(await issueCaptureHandshake(s.client, w.ctx, w.staff, asked.clientId), { ok: false, code: "asked" });
    const none = await rows(s.client, w.ws, "SELECT id FROM capture_handshake_tokens WHERE capture_id = ANY($1::uuid[])", [[young.capture, asked.capture]]);
    assert.deepEqual(none, []);
    assert.equal((await rows(s.client, w.ws, "SELECT id FROM audit_log WHERE action = 'capture.handshake_issue'", [])).length, 0, "a refusal writes no audit row");
    // An adult at a college fair (adult = true) gets one.
    const grown = await booth(s, w, { adult: true });
    assert.equal((await issueCaptureHandshake(s.client, w.ctx, w.staff, grown.clientId)).ok, true);

    // Expired: back-dated past its 30 minutes.
    await admin.query("UPDATE capture_handshake_tokens SET created_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute' WHERE capture_id = $1::uuid", [grown.capture]);
    assert.equal(await handshakeStatus(s.client, w.ws, w.staff, grown.clientId), "expired");
    // Answered: the visitor's form used it.
    const b = await booth(s, w);
    await issueCaptureHandshake(s.client, w.ctx, w.staff, b.clientId);
    await withWorkspace(s.client, w.ws, (tx) => tx.query("UPDATE capture_handshake_tokens SET used_at = now() WHERE capture_id = $1::uuid", [b.capture]));
    assert.equal(await handshakeStatus(s.client, w.ws, w.staff, b.clientId), "answered");
  });
});

test("finishCapture keeps a person already on the capture (COALESCE): the card job never undoes the handshake's link", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const personOf = async (capture: string) => (await rows(s.client, w.ws, "SELECT person_id FROM captures WHERE id = $1::uuid", [capture]))[0]?.person_id ?? null;
    // No person yet: the job's person is set, as before.
    const a = await booth(s, w);
    const fromCard = await person(s, w, "Card Person");
    await finish(s, w, a.capture, fromCard);
    assert.equal(await personOf(a.capture), fromCard);
    // The visitor answered through the handshake before the card was read: the claim linked their person first.
    const b = await booth(s, w);
    const t = await issueCaptureHandshake(s.client, w.ctx, w.staff, b.clientId);
    assert.ok(t.ok);
    const linked = await createPgHandshake(s.client).claim(w.ws, { captureId: b.capture, tokenHash: hashToken(t.token) }, { name: "Asha Visitor", organisation: null, phone: null, email: "asha.first@example.com" }, w.ctx);
    assert.ok(linked);
    assert.equal(await personOf(b.capture), linked);
    // The card job then finishes with the card's person, or with none (kept for review, a failed read): the link stays.
    const other = await person(s, w, "Card Read Later");
    await finish(s, w, b.capture, other);
    assert.equal(await personOf(b.capture), linked, "the handshake's person is kept");
    await finish(s, w, b.capture, null);
    assert.equal(await personOf(b.capture), linked, "a finish with no person does not clear it");
    const [status] = await rows(s.client, w.ws, "SELECT status FROM captures WHERE id = $1::uuid", [b.capture]);
    assert.equal(status?.status, "done", "the rest of the finish is written");
  });
});

test("the card page's visitor answer: the receipts recorded with this capture and the visitor_qr drafts (CR2-P6)", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const b = await booth(s, w);
    assert.equal(await captureVisitorAnswer(s.client, w.ws, b.capture), null, "no answer before the visitor scans");
    const t = await issueCaptureHandshake(s.client, w.ctx, w.staff, b.clientId);
    assert.ok(t.ok);
    const deps = visitorDeps(s, app);
    const view = await visitorFormView(deps, b.formToken, { capture: t.token });
    assert.equal(view.capture, t.token, "the token from Expo Mode opens the linked form");
    const r = await submitVisitor(deps, b.formToken, filled({ capture: t.token, ticked: ["follow_up"] }));
    assert.ok(r.ok && r.kind === "receipt", JSON.stringify(r));
    assert.equal(await handshakeStatus(s.client, w.ws, w.staff, b.clientId), "answered");
    const a = await captureVisitorAnswer(s.client, w.ws, b.capture);
    assert.ok(a);
    assert.deepEqual(a.receipts.map((x) => [x.purpose, x.channel]).sort(), [["follow_up", "email"], ["follow_up", "whatsapp"]]);
    assert.deepEqual(a.drafts, [{ purpose: "follow_up", status: "waiting" }]);
    assert.equal(a.timeZone, "Asia/Kolkata");
    const v = visitorAnswerView(a);
    assert.ok(v);
    assert.equal(v.deskHref, "/approvals");
    assert.ok(!JSON.stringify(v).includes("Asha") && !JSON.stringify(v).includes("example.com"), "purposes and channels only");
    // The card job reads the card afterwards: the capture keeps the visitor's person and its answer.
    const card = await person(s, w, "Card Person");
    await finish(s, w, b.capture, card);
    assert.equal((await captureVisitorAnswer(s.client, w.ws, b.capture))?.receipts.length, 2);
    assert.equal((await s.verifier.verifyStored({ workspaceId: w.ws })).ok, true, "the ledger still verifies");
  });
});
