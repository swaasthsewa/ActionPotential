// The receipt page's export, erase and "Withdraw this purpose" paths against a real Postgres, through the same functions the
// routes call (CR1-R42.2 to CR1-R42.4, CR1-R41.2, OD-B = A, OD-K = A, AC-R37.10, AC-P9; the export's N-07 scope: only what the
// link's receipts hold, no facts or interactions). SKIPPED unless AP_TEST_DATABASE_URL is
// set (migrations 0001 to 0026 applied, a role that may SET ROLE ap_app).
// DATA LEFT BEHIND: the ledger is append-only, so the workspaces stay. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newToken } from "../../src/platform/security/tokens.ts";
import { createPgAuditWriter } from "../../src/platform/audit/index.ts";
import { createWithdrawalService } from "../../src/modules/drafts/index.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { createPgPersonDirectory } from "../../src/modules/identity/pg-store.ts";
import { createPgEventContextLoader, createPgPublicResolver, issueReceiptToken, loadBusiness, receiptById } from "../../src/views/public-store.ts";
import { receiptPageView, withdrawAction, type ReceiptDeps } from "../../src/views/public-consent.ts";
import { receiptEraseAction, receiptErasureNotice, receiptExportAction, type ReceiptErasureDeps } from "../../src/views/erasure.ts";
import { isDemoCopy } from "../../src/modules/demo/pg-store.ts";
import { createPgHolderStore } from "../../src/views/holder-store.ts";
import { openPool, skip, type Pool } from "./pg-helpers.ts";
import { newTrustWorkspace, openAppPool, seedPerson, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

function depsFor(s: ReturnType<typeof trustServices>, app: Pool) {
  const resolver = createPgPublicResolver(app);
  const erasure: ReceiptErasureDeps & { isDemoCopy(ws: string): Promise<boolean> } = {
    resolver,
    receiptById: (ws, id) => receiptById(s.client, ws, id),
    business: (ws) => loadBusiness(s.client, ws),
    service: s.erasure,
    consent: s.consent,
    holder: createPgHolderStore(s.client),
    isDemoCopy: (ws) => isDemoCopy(s.client, ws),
  };
  const receipt: ReceiptDeps = {
    resolver,
    consent: s.consent,
    receiptById: (ws, id) => receiptById(s.client, ws, id),
    business: (ws) => loadBusiness(s.client, ws),
    loadEvent: createPgEventContextLoader(s.client),
    withdrawal: createWithdrawalService({
      recorder: s.recorder,
      consent: s.consent,
      store: createPgDraftStore(s.client),
      people: createPgPersonDirectory(s.client),
      tx: s.tx.runner,
      audit: createPgAuditWriter(s.client),
    }),
  };
  return { erasure, receipt };
}

async function tokenFor(s: ReturnType<typeof trustServices>, w: Workspace, receiptId: string): Promise<string> {
  const t = newToken();
  await issueReceiptToken(s.client, w.ws, receiptId, t.hash);
  return t.token;
}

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

test("Download my data returns only what the link's receipts hold: no facts, interactions, salts or other person (CR1-R42.2, N-07)", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { name: "Export Traders" });
    const me = await seedPerson(s, w, `Me${randomUUID().slice(0, 8)}`, 101);
    const other = await seedPerson(s, w, `Other${randomUUID().slice(0, 8)}`, 102);
    const { erasure } = depsFor(s, app);
    const token = await tokenFor(s, w, me.receipts[0]);

    const r = await receiptExportAction(erasure, token);
    assert.ok(r.ok);
    assert.match(r.filename, /^my-data-\d{4}-\d{2}-\d{2}\.json$/);
    const body = JSON.parse(r.body);
    assert.equal(body.business, "Export Traders");
    assert.deepEqual(Object.keys(body).sort(), ["business", "events", "fullCopy", "generatedAt", "given", "ledger", "receipts", "scope", "version"]);
    // The values given on the form, proven by the receipts' salted hashes.
    assert.deepEqual(body.given, { name: me.name, email: me.email, phone: me.phone });
    assert.equal(body.receipts.length, me.receipts.length);
    for (const x of body.receipts) {
      assert.equal("fieldSalts" in x, false);
      assert.equal("capturedBy" in x, false);
      assert.ok(x.fieldHashes && x.payloadDigest && x.signature);
    }
    assert.equal(body.events.length, me.receipts.length);
    assert.equal(body.ledger.head.seq, (await s.consent.allEvents(w.ws)).length);
    // Facts, quotes, interaction summaries, drafts and next actions stay in the owner's export.
    for (const needle of ["Head of buying", `${me.name} said call`, `${me.name} asked for a quote`, `Dear ${me.name}`, `Call ${me.phone}`, "40 lakh"]) {
      assert.equal(r.body.includes(needle), false, needle);
    }
    for (const key of ['"facts"', '"interactions"', '"identities"', '"drafts"']) assert.equal(r.body.includes(key), false, key);
    assert.equal(r.body.includes(other.name), false);
    assert.equal(r.body.includes(other.email), false);
    assert.equal(r.body.includes(w.staff), false, "no member ids");
    assert.deepEqual(await receiptExportAction(erasure, "not-a-real-token-at-all"), { ok: false, status: 404, message: "This link is not valid. Ask the person who gave it to you for a new one." });
  });
});

test("outside a demo copy, Erase my personal details records one request with its audit row and shows the due date (CR1-R42.4)", { skip }, async () => {
  await withPools(async (app, admin) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const me = await seedPerson(s, w, `Ask${randomUUID().slice(0, 8)}`, 111);
    const { erasure } = depsFor(s, app);
    const token = await tokenFor(s, w, me.receipts[0]);
    const first = await receiptEraseAction(erasure, token);
    const m = /^\/c\/r\/[^?]+\?erasure_requested=1&due=(\d{4}-\d{2}-\d{2})$/.exec(first.location);
    assert.ok(m, first.location);
    const second = await receiptEraseAction(erasure, token);
    assert.equal(second.location, first.location, "the same open request");
    const rows = (await admin.query("SELECT id, receipt_id, due_at - requested_at AS gap FROM erasure_requests WHERE workspace_id = $1::uuid", [w.ws])).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].receipt_id, me.receipts[0]);
    assert.equal(Number((await admin.query("SELECT count(*)::int AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'erasure_request.create' AND actor = $2", [w.ws, `person:${me.id}`])).rows[0].n), 1);
    // Nothing was erased yet.
    assert.equal((await admin.query("SELECT status FROM people WHERE id = $1::uuid", [me.id])).rows[0].status, "active");
    const notice = receiptErasureNotice({ erasure_requested: "1", due: m[1] });
    assert.equal(notice?.kind, "requested");
    assert.match(notice?.text ?? "", /must complete it by \d{1,2} \w+ \d{4}, within 30 days\.$/);
    assert.deepEqual(await receiptEraseAction(erasure, "x".repeat(20)), { location: "/" });
  });
});

test("in a demo copy, Erase my personal details erases at once and the receipt page still shows the erased receipt (CR1-R42.3, CR1-P7)", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { demo: true });
    const me = await seedPerson(s, w, `Now${randomUUID().slice(0, 8)}`, 121);
    const { erasure, receipt } = depsFor(s, app);
    const token = await tokenFor(s, w, me.receipts[0]);
    assert.equal((await receiptPageView(receipt, token)).erased, false);
    const r = await receiptEraseAction(erasure, token);
    assert.equal(r.location, `/c/r/${token}?erased=1`);
    const page = await receiptPageView(receipt, token);
    assert.equal(page.state, "ready", "not an invalid link");
    assert.equal(page.erased, true);
    assert.ok(page.items.length > 0);
    assert.ok(page.items.every((i) => i.state === "erased" && i.withdrawLabel === null && i.receiptId === null));
    assert.equal(page.canWithdrawAll, false);
    assert.equal(receiptErasureNotice({ erased: "1" })?.kind, "erased");
    assert.deepEqual(await s.verifier.verifyStored(w.ctx), { ok: true, keysTrusted: true });
    // The export after the erasure holds no personal field.
    const ex = await receiptExportAction(erasure, token);
    assert.ok(ex.ok);
    const body = JSON.parse(ex.body);
    assert.deepEqual(body.given, {}, "the salts are gone, so nothing can be proven or shown");
    assert.ok(body.events.some((e: { kind: string }) => e.kind === "erased"));
    for (const needle of [me.name, me.email, me.phone]) assert.equal(ex.body.includes(needle), false, needle);
    // A second press leaves it as it is.
    assert.equal((await receiptEraseAction(erasure, token)).location, `/c/r/${token}?erased=1`);
  });
});

test("Withdraw this purpose limits the withdrawal to that receipt of the link; everything still withdraws all (OD-B = A, CR1-R41.2)", { skip }, async () => {
  await withPools(async (app) => {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client);
    const me = await seedPerson(s, w, `Wd${randomUUID().slice(0, 8)}`, 131);
    const other = await seedPerson(s, w, `Wo${randomUUID().slice(0, 8)}`, 132);
    const { receipt } = depsFor(s, app);
    const token = await tokenFor(s, w, me.receipts[0]);
    const page = await receiptPageView(receipt, token);
    const followUp = page.items.find((i) => i.purpose === "follow_up");
    assert.ok(followUp?.receiptId);
    const count = async () => (await s.consent.allEvents(w.ws)).length;
    const n0 = await count();

    // Another person's receipt, or a purpose that does not match the receipt, is refused and nothing is written.
    const refusedOther = await withdrawAction(receipt, token, "", other.receipts[0]);
    assert.equal(refusedOther.location, `/c/r/${token}?error=choice`);
    const refusedMismatch = await withdrawAction(receipt, token, "event_updates", followUp.receiptId);
    assert.equal(refusedMismatch.ok, false);
    assert.equal(await count(), n0);

    const done = await withdrawAction(receipt, token, "", followUp.receiptId);
    assert.ok(done.ok);
    assert.match(done.location, /\?withdrawn=follow_up&at=/);
    const events = await s.consent.allEvents(w.ws);
    assert.equal(events.length, n0 + 1);
    assert.deepEqual([events[events.length - 1].kind, events[events.length - 1].receiptId], ["withdrawn", followUp.receiptId]);
    assert.deepEqual(await s.gate.allow({ personId: me.id, purpose: "follow_up", channel: "email" }, w.ctx), { allowed: false, reason: "consent was withdrawn for this purpose" });
    assert.deepEqual(await s.gate.allow({ personId: me.id, purpose: "event_updates", channel: "whatsapp" }, w.ctx), { allowed: true });
    const after = await receiptPageView(receipt, token);
    assert.deepEqual(after.items.map((i) => [i.purpose, i.state]).sort(), [["event_updates", "active"], ["follow_up", "withdrawn"]]);
    // Again on the same receipt: confirmed, nothing new recorded.
    assert.ok((await withdrawAction(receipt, token, "", followUp.receiptId)).ok);
    assert.equal(await count(), n0 + 1);

    // "Withdraw everything" is unchanged: every purpose the person still holds.
    assert.ok((await withdrawAction(receipt, token, "all")).ok);
    assert.deepEqual(await s.gate.allow({ personId: me.id, purpose: "event_updates", channel: "whatsapp" }, w.ctx), { allowed: false, reason: "consent was withdrawn for this purpose" });
    assert.deepEqual(await s.gate.allow({ personId: other.id, purpose: "follow_up", channel: "email" }, w.ctx), { allowed: true }, "the other person is untouched");
  });
});
