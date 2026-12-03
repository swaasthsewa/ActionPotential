// CR-02 W2-F4 on Postgres (migration 0041; CR2-R23.2, CR2-R23.3, CR2-P6): capture_handshake_tokens (forced RLS, the capture's
// own workspace, used once, 30 minutes), resolve_capture_handshake (owned by ap_definer, run by ap_app; token hash in, the
// workspace, capture and event ids out, for an unused token before its expiry only), and the booth form linked to the capture:
// the visitor's own basis on the capture's person, the signed receipt, the token marked used, the visitor_qr drafts, and a
// used, expired or wrong-event token falling back to the plain form. The ledger still verifies, and erasing the person deletes
// the capture's tokens. Needs AP_TEST_DATABASE_URL (a disposable database: the ledger is append-only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { issueChallenge, leadingZeroBits, POW_BITS } from "../../src/platform/security/pow.ts";
import { HandshakeRefused, issueHandshakeToken, newHandshakeToken } from "../../src/modules/consent/handshake.ts";
import { HANDSHAKE_LINE, submitVisitor, visitorFormView, type VisitorDeps } from "../../src/views/public-consent.ts";
import { createPgEventContextLoader, createPgHandshake, createPgPersonWriter, createPgPublicResolver, issueReceiptToken } from "../../src/views/public-store.ts";
import { eventToken } from "../../src/views/events.ts";
import { createPgComposer } from "../../src/modules/drafts/compose-pg.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { asRole, hasCode, openPool, skip, type Pool, type Row } from "./pg-helpers.ts";
import { ledgerState, MASTER, newTrustWorkspace, openAppPool, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

type S = ReturnType<typeof trustServices>;
const POW_KEY = ["pow", "key", "for", "tests"].join("-");
const NOW = Date.parse("2026-12-02T08:00:00.000Z");

function solve(challenge: string): string {
  for (let i = 0; ; i++) {
    if (leadingZeroBits(createHash("sha256").update(`${challenge}:${i}`).digest()) >= POW_BITS) return String(i);
  }
}
const filled = (over: Record<string, unknown> = {}) => {
  const challenge = issueChallenge(POW_KEY, NOW);
  return { name: "Neha Visitor", email: "neha.visitor@example.com", phone: "+91 99999 01081", organisation: "", website: "", powChallenge: challenge, powNonce: solve(challenge), ticked: ["follow_up"], ...over };
};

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

/** A trade show with its Booth_QR token, and one not-asked capture (with a person when `person` is given). */
async function booth(s: S, w: Workspace, opts: { person?: { name: string; email: string } | null; agreement?: string; adult?: boolean | null } = {}) {
  const event = randomUUID();
  const capture = randomUUID();
  let personId: string | null = null;
  await withWorkspace(s.client, w.ws, async (tx) => {
    await tx.query("INSERT INTO events (id, workspace_id, name, kind, notice_version, notice_text) VALUES ($1::uuid, $2::uuid, 'Pune Trade Show', 'trade_show', 'n1', 'Notice')", [event, w.ws]);
    const t = eventToken(MASTER, w.ws, event);
    await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'visitor_form', $3::uuid)", [w.ws, t.hash, event]);
    if (opts.person) {
      personId = randomUUID();
      await tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3)", [personId, w.ws, opts.person.name]);
      await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [w.ws, personId, opts.person.email]);
    }
    await tx.query(
      "INSERT INTO captures (id, workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, person_id, status, adult) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, now(), 'warm', $6, $7::uuid, 'done', $8)",
      [capture, w.ws, event, `hs-${capture}`, w.staff, opts.agreement ?? "not_asked", personId, opts.adult ?? null],
    );
  });
  return { event, capture, personId, formToken: eventToken(MASTER, w.ws, event).token };
}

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

const issue = (s: S, w: Workspace, capture: string) => s.tx.runner.run(w.ws, () => issueHandshakeToken(s.client, w.ws, capture));

test("capture_handshake_tokens: forced RLS, the capture's own workspace, 30 minutes, used once; the resolver returns ids only", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const b = await booth(s, w);
    const t = await issue(s, w, b.capture);
    const [row] = await rows(s.client, w.ws, "SELECT capture_id, token_hash, used_at, expires_at - created_at AS valid FROM capture_handshake_tokens WHERE capture_id = $1::uuid", [b.capture]);
    assert.ok((row?.token_hash as Buffer).equals(hashToken(t.token)), "only the hash is stored");
    assert.equal(row?.used_at, null);
    assert.equal((row?.valid as { minutes?: number })?.minutes, 30);
    assert.ok(Math.abs(t.expiresAt.getTime() - Date.now() - 30 * 60_000) < 120_000);
    // The resolver: workspace, capture and event, nothing else.
    const resolved = await app.query("SELECT * FROM resolve_capture_handshake($1::bytea)", [hashToken(t.token)]);
    assert.deepEqual((resolved as unknown as { fields: { name: string }[] }).fields.map((f) => f.name), ["workspace_id", "capture_id", "event_id"]);
    assert.deepEqual(resolved.rows, [{ workspace_id: w.ws, capture_id: b.capture, event_id: b.event }]);
    assert.deepEqual((await app.query("SELECT * FROM resolve_capture_handshake($1::bytea)", [hashToken(newHandshakeToken().token)])).rows, []);
    const fn = (await admin.query("SELECT r.rolname AS owner, p.prosecdef, has_function_privilege('ap_app', p.oid, 'EXECUTE') AS app, has_function_privilege('ap_web_login', p.oid, 'EXECUTE') AS login, p.proconfig FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner WHERE p.proname = 'resolve_capture_handshake'")).rows[0];
    assert.deepEqual([fn?.owner, fn?.prosecdef, fn?.app, fn?.login, fn?.proconfig], ["ap_definer", true, true, false, ["search_path=pg_catalog, public"]]);
    const meta = (await admin.query("SELECT relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'capture_handshake_tokens'")).rows[0];
    assert.deepEqual(meta, { on: true, forced: true });
    // Another workspace sees nothing and cannot attach a token to this capture.
    const other = await newTrustWorkspace(s.client);
    assert.deepEqual(await rows(s.client, other.ws, "SELECT id FROM capture_handshake_tokens", []), []);
    await assert.rejects(
      asRole(admin, "ap_app", other.ws, (q) => q("INSERT INTO capture_handshake_tokens (workspace_id, capture_id, token_hash) VALUES ($1::uuid, $2::uuid, $3)", [other.ws, b.capture, newHandshakeToken().hash])),
      hasCode("23503"),
    );
    await assert.rejects(issue(s, other, b.capture), (e: unknown) => e instanceof HandshakeRefused && e.code === "not_found", "RLS hides the other workspace's capture");
    // ap_app may not delete a token, and a used token cannot change again.
    await assert.rejects(asRole(admin, "ap_app", w.ws, (q) => q("DELETE FROM capture_handshake_tokens WHERE capture_id = $1::uuid", [b.capture])), hasCode("42501"));
    await asRole(admin, "ap_app", w.ws, (q) => q("UPDATE capture_handshake_tokens SET used_at = now() WHERE capture_id = $1::uuid", [b.capture]));
    await assert.rejects(asRole(admin, "ap_app", w.ws, (q) => q("UPDATE capture_handshake_tokens SET used_at = now() + interval '1 minute' WHERE capture_id = $1::uuid", [b.capture])), hasCode("23000"));
    assert.deepEqual((await app.query("SELECT * FROM resolve_capture_handshake($1::bytea)", [hashToken(t.token)])).rows, [], "a used token no longer resolves");
    // Only a not-asked capture of an adult (or of an unasked age) gets a token.
    const asked = await booth(s, w, { agreement: "card_given" });
    await assert.rejects(issue(s, w, asked.capture), (e: unknown) => e instanceof HandshakeRefused && e.code === "asked");
    const young = await booth(s, w, { adult: false });
    await assert.rejects(issue(s, w, young.capture), (e: unknown) => e instanceof HandshakeRefused && e.code === "minor");
  });
});

test("the booth form opened with a valid token records the visitor's own basis on the capture's person and composes the draft (CR2-R23.2, CR2-P6)", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const b = await booth(s, w, { person: { name: "Neha Card", email: "neha.card@example.com" } });
    const t = await issue(s, w, b.capture);
    const deps = visitorDeps(s, app);
    const view = await visitorFormView(deps, b.formToken, { capture: t.token });
    assert.deepEqual([view.state, view.capture, view.handshakeLine], ["ready", t.token, HANDSHAKE_LINE]);
    assert.ok(!JSON.stringify(view).includes("Neha"), "nothing about the capture's person (CR2-R23.3)");
    const before = await ledgerState(s.client, w.ws);
    const r = await submitVisitor(deps, b.formToken, filled({ capture: t.token, ticked: ["follow_up", "event_updates"] }));
    assert.ok(r.ok && r.kind === "receipt", JSON.stringify(r));
    const receipts = await rows(s.client, w.ws, "SELECT person_id, method, purpose, channel, evidence_ref FROM consent_receipts WHERE workspace_id = $1::uuid ORDER BY purpose, channel", [w.ws]);
    assert.equal(receipts.length, 4, "follow_up and event_updates on both channels");
    for (const x of receipts) {
      assert.deepEqual([x.person_id, x.method], [b.personId, "self_qr"]);
      assert.match(String(x.evidence_ref), new RegExp(`^event:${b.event};form:[0-9a-f-]{36};capture:${b.capture}$`));
    }
    const after = await ledgerState(s.client, w.ws);
    assert.deepEqual([after.receipts - before.receipts, after.events - before.events], [4, 4], "appended, nothing changed (CR2-P6)");
    assert.equal((await s.verifier.verifyStored({ workspaceId: w.ws })).ok, true);
    // The token is used; the capture's person gained the visitor's phone and email; one masked audit row names the link.
    const [tok] = await rows(s.client, w.ws, "SELECT used_at IS NOT NULL AS used FROM capture_handshake_tokens WHERE capture_id = $1::uuid", [b.capture]);
    assert.equal(tok?.used, true);
    const ids = await rows(s.client, w.ws, "SELECT kind, value_normalised FROM identities WHERE person_id = $1::uuid ORDER BY kind, value_normalised", [b.personId]);
    assert.deepEqual(ids.map((i) => `${i.kind}:${i.value_normalised}`), ["email:neha.card@example.com", "email:neha.visitor@example.com", "phone:+919999901081"]);
    const audit = await rows(s.client, w.ws, "SELECT actor, after::text AS after FROM audit_log WHERE action = 'capture.handshake_link' AND entity_id = $1", [b.capture]);
    assert.equal(audit.length, 1);
    assert.equal(audit[0]?.actor, `person:${b.personId}`);
    assert.ok(!String(audit[0]?.after).includes("neha"), "ids only");
    // composeDraft (origin visitor_qr) made one waiting draft per ticked purpose, for the capture's person; nothing is sent.
    const drafts = await rows(s.client, w.ws, "SELECT person_id, purpose, origin, status FROM drafts WHERE workspace_id = $1::uuid ORDER BY created_at, id", [w.ws]);
    assert.deepEqual(drafts.map((d) => [d.person_id, d.purpose, d.origin, d.status]), [[b.personId, "follow_up", "visitor_qr", "waiting"], [b.personId, "event_updates", "visitor_qr", "waiting"]]);
    // The same token again: the plain form, with nothing that says why, and a submit with it links nothing.
    const again = await visitorFormView(deps, b.formToken, { capture: t.token });
    assert.deepEqual([again.capture, again.handshakeLine], [null, null]);
    const second = await submitVisitor(deps, b.formToken, filled({ capture: t.token, email: "someone.else@example.com", phone: "" }));
    assert.ok(second.ok);
    const newest = await rows(s.client, w.ws, "SELECT person_id, evidence_ref FROM consent_receipts WHERE workspace_id = $1::uuid ORDER BY captured_at DESC, id DESC LIMIT 1", [w.ws]);
    assert.notEqual(newest[0]?.person_id, b.personId);
    assert.doesNotMatch(String(newest[0]?.evidence_ref), /capture:/);
  });
});

test("an expired or wrong-event token gives the plain form; a capture with no person yet is linked to the visitor's person", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const deps = visitorDeps(s, app);
    // Expired: 31 minutes old.
    const old = await booth(s, w);
    const t1 = await issue(s, w, old.capture);
    await admin.query("UPDATE capture_handshake_tokens SET created_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute' WHERE capture_id = $1::uuid", [old.capture]);
    assert.equal((await visitorFormView(deps, old.formToken, { capture: t1.token })).capture, null);
    // Wrong event: a token for a capture at another event of the same workspace.
    const other = await booth(s, w);
    const t2 = await issue(s, w, other.capture);
    assert.equal((await visitorFormView(deps, old.formToken, { capture: t2.token })).capture, null);
    const wrong = await submitVisitor(deps, old.formToken, filled({ capture: t2.token, email: "wrong.event@example.com", phone: "" }));
    assert.ok(wrong.ok);
    const [unused] = await rows(s.client, w.ws, "SELECT used_at FROM capture_handshake_tokens WHERE capture_id = $1::uuid", [other.capture]);
    assert.equal(unused?.used_at, null, "a wrong-event token is not used up");
    // A capture whose card is not read yet: the visitor's person is linked to it.
    const r = await submitVisitor(deps, other.formToken, filled({ capture: t2.token, email: "fresh.visitor@example.com", phone: "" }));
    assert.ok(r.ok);
    const [cap] = await rows(s.client, w.ws, "SELECT c.person_id, p.display_name FROM captures c JOIN people p ON p.id = c.person_id WHERE c.id = $1::uuid", [other.capture]);
    assert.equal(cap?.display_name, "Neha Visitor");
    const [rc] = await rows(s.client, w.ws, "SELECT person_id FROM consent_receipts WHERE evidence_ref LIKE $1", [`%capture:${other.capture}`]);
    assert.equal(rc?.person_id, cap?.person_id);
    assert.equal((await s.verifier.verifyStored({ workspaceId: w.ws })).ok, true);
  });
});

test("erasing the capture's person deletes the capture and its handshake tokens", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const b = await booth(s, w, { person: { name: "Erase Me", email: "erase.me@example.com" } });
    await issue(s, w, b.capture);
    await issue(s, w, b.capture);
    assert.equal((await rows(s.client, w.ws, "SELECT id FROM capture_handshake_tokens WHERE capture_id = $1::uuid", [b.capture])).length, 2);
    await s.erasure.eraseAsOwner({ ...w.ctx, role: "owner" }, String(b.personId), w.owner);
    assert.deepEqual((await admin.query("SELECT id FROM capture_handshake_tokens WHERE capture_id = $1::uuid", [b.capture])).rows, []);
    assert.deepEqual((await admin.query("SELECT id FROM captures WHERE id = $1::uuid", [b.capture])).rows, []);
  });
});

test("the demo purge removes an expired copy's handshake tokens with its captures", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { demo: "expired" });
    const b = await booth(s, w);
    await issue(s, w, b.capture);
    await asRole(admin, "ap_app", w.ws, (q) => q("SELECT purge_demo_workspace($1::uuid)", [w.ws]));
    assert.deepEqual((await admin.query("SELECT id FROM capture_handshake_tokens WHERE workspace_id = $1::uuid", [w.ws])).rows, []);
    assert.deepEqual((await admin.query("SELECT id FROM workspaces WHERE id = $1::uuid", [w.ws])).rows, []);
  });
});
