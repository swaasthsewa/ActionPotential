// The Passport receipt page against a real Postgres, wired as src/web-data.ts wires it: the holder line from the salted-hash match,
// the stored-ledger check, and both erasure paths with the owner's "Complete erasure" on Today (CR-01 tasks 33.2 and 34.1;
// CR1-R41.1, CR1-R41.3, CR1-R42.3, CR1-R42.4, CR1-P7, OD-K = A, N-07). SKIPPED unless AP_TEST_DATABASE_URL is set (migrations
// 0001 to 0026 applied, a role that may SET ROLE ap_app). DATA LEFT BEHIND: the ledger is append-only. Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newToken } from "../../src/platform/security/tokens.ts";
import { createPgAuditWriter } from "../../src/platform/audit/index.ts";
import { createWithdrawalService } from "../../src/modules/drafts/index.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import { createPgPersonDirectory } from "../../src/modules/identity/pg-store.ts";
import { isDemoCopy } from "../../src/modules/demo/pg-store.ts";
import { openErasureRequests } from "../../src/modules/erasure/pg-store.ts";
import { createPgEventContextLoader, createPgPublicResolver, issueReceiptToken, loadBusiness, receiptById } from "../../src/views/public-store.ts";
import { receiptPageView, type ReceiptDeps } from "../../src/views/public-consent.ts";
import { completeErasureAction, erasureRequestViews, receiptEraseAction, type ReceiptErasureDeps } from "../../src/views/erasure.ts";
import { createPgHolderStore } from "../../src/views/holder-store.ts";
import { passportView } from "../../src/views/passport.ts";
import { PURPOSE_LABELS } from "../../src/views/approvals.ts";
import { skip } from "./pg-helpers.ts";
import { newTrustWorkspace, openAppPool, seedPerson, trustServices, type Workspace } from "./trust-pg-fixtures.ts";

function wire(s: ReturnType<typeof trustServices>, app: Parameters<typeof createPgPublicResolver>[0]) {
  const resolver = createPgPublicResolver(app);
  const holder = createPgHolderStore(s.client);
  const receipt: ReceiptDeps = {
    resolver,
    consent: s.consent,
    receiptById: (ws, id) => receiptById(s.client, ws, id),
    business: (ws) => loadBusiness(s.client, ws),
    loadEvent: createPgEventContextLoader(s.client),
    withdrawal: createWithdrawalService({ recorder: s.recorder, consent: s.consent, store: createPgDraftStore(s.client), people: createPgPersonDirectory(s.client), tx: s.tx.runner, audit: createPgAuditWriter(s.client) }),
    holder,
    chainCheck: async (ws) => {
      const r = await s.verifier.verifyStored({ workspaceId: ws });
      return r.ok ? { ok: true, brokenAt: null } : { ok: false, brokenAt: r.firstBreakSeq };
    },
    isDemoCopy: (ws) => isDemoCopy(s.client, ws),
  };
  const erasure: ReceiptErasureDeps & { isDemoCopy(ws: string): Promise<boolean> } = {
    resolver,
    receiptById: receipt.receiptById,
    business: receipt.business,
    service: s.erasure,
    consent: s.consent,
    holder,
    isDemoCopy: (ws) => isDemoCopy(s.client, ws),
  };
  return { receipt, erasure };
}

async function tokenFor(s: ReturnType<typeof trustServices>, w: Workspace, receiptId: string): Promise<string> {
  const t = newToken();
  await issueReceiptToken(s.client, w.ws, receiptId, t.hash);
  return t.token;
}

test("a demo copy: the passport shows the holder, then [erased] with the chain still valid after Erase my personal details", { skip }, async () => {
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { demo: true, name: "Passport Demo" });
    const me = await seedPerson(s, w, `Pp${randomUUID().slice(0, 8)}`, 301);
    const { receipt, erasure } = wire(s, app);
    const token = await tokenFor(s, w, me.receipts[0]);
    const now = new Date();

    const before = await receiptPageView(receipt, token);
    assert.equal(before.demo, true);
    assert.deepEqual(before.holder, { name: me.name, email: me.email, phone: me.phone });
    assert.deepEqual(before.chain, { ok: true, brokenAt: null });
    const p0 = passportView(before, {}, now, { demo: before.demo, purposeLabels: PURPOSE_LABELS });
    assert.match(p0.holderLine, new RegExp(`^Holder: ${me.name} · ${me.email} · `));
    assert.match(p0.erase?.note ?? "", /^This is a demo copy/);

    assert.equal((await receiptEraseAction(erasure, token)).location, `/c/r/${token}?erased=1`);
    const after = await receiptPageView(receipt, token);
    assert.equal(after.erased, true);
    assert.deepEqual(after.holder, {});
    assert.deepEqual(after.chain, { ok: true, brokenAt: null }, "the ledger verifies after the erasure (CR1-P7)");
    const p1 = passportView(after, {}, now, { demo: true, purposeLabels: PURPOSE_LABELS });
    assert.equal(p1.holderLine, "Holder: [erased]");
    assert.deepEqual(p1.check.pill, { tone: "leaf", text: "Personal fields erased (chain valid)" });
    assert.equal(JSON.parse(p1.check.json).chain, "verified");
    for (const needle of [me.name, me.email, me.phone]) assert.equal(JSON.stringify(p1).includes(needle), false, needle);
  } finally {
    await app.end();
  }
});

test("a real workspace: Erase my personal details records a request, Today lists it, and Complete erasure runs the owner erasure", { skip }, async () => {
  const app = await openAppPool();
  try {
    const s = trustServices(app);
    const w = await newTrustWorkspace(s.client, { name: "Passport Real" });
    const me = await seedPerson(s, w, `Pr${randomUUID().slice(0, 8)}`, 311);
    const { receipt, erasure } = wire(s, app);
    const token = await tokenFor(s, w, me.receipts[0]);
    const asked = await receiptEraseAction(erasure, token);
    assert.match(asked.location, /\?erasure_requested=1&due=\d{4}-\d{2}-\d{2}$/);
    const stillHeld = await receiptPageView(receipt, token);
    assert.equal(stillHeld.erased, false, "nothing is erased by the link outside a demo copy");
    assert.equal(stillHeld.demo, false);

    const open = erasureRequestViews(await openErasureRequests(s.client, w.ws), new Date());
    assert.equal(open.length, 1);
    assert.deepEqual([open[0].who, open[0].personId, open[0].overdue, open[0].completeLabel], [me.name, me.id, false, "Complete erasure"]);

    const staff = await completeErasureAction({ ...w.ctx, role: "staff" }, w.staff, open[0].id, s.erasure);
    assert.equal(staff.location, "/?error=erasure_owner_only");
    const done = await completeErasureAction({ ...w.ctx, role: "owner" }, w.owner, open[0].id, s.erasure);
    assert.equal(done.location, "/?erasure=completed");
    assert.deepEqual(await openErasureRequests(s.client, w.ws), []);
    const erased = await receiptPageView(receipt, token);
    assert.deepEqual([erased.erased, erased.chain], [true, { ok: true, brokenAt: null }]);
    assert.ok((await s.checkpointStore.latest(w.ws)) !== null, "the erasure signed a checkpoint");
  } finally {
    await app.end();
  }
});
