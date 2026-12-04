// Erasure service, export and erasure actions, the printable person export, and the consent-view additions, with fakes
// (original tasks 35.1 and 35.2; CR1-R42.1 to CR1-R42.4, CR1-R39.2, CR1-R39.3, AC-R12.7, AC-R40.6, AC-R40.8, OD-K = A; the holder
// export's N-07 scope: only what the link's receipts hold).
// The Postgres side is in tests/unit/erasure-pg.test.ts and tests/unit/receipt-erasure-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { createErasureService, fullCopySentence, holderExport, type ErasureStore, type PersonExportData } from "../../src/modules/erasure/index.ts";
import type { CheckpointWriter } from "../../src/modules/consent/checkpoint/index.ts";
import type { ConsentLedger } from "../../src/modules/consent/ledger/index.ts";
import type { ConsentEvent, SignedReceipt } from "../../src/modules/consent/types.ts";
import { completeErasureAction, erasureRequestViews, erasureResultText, ownerExportAction, receiptEraseAction, receiptErasureNotice, receiptExportAction } from "../../src/views/erasure.ts";
import { personExportPage, valueText } from "../../src/views/person-export.ts";
import { receiptState } from "../../src/views/public-consent.ts";
import { breakCodeOf, BREAK_REASONS, ledgerEvents, verifyPostedCopy } from "../../src/views/consent.ts";
import { checkText } from "../../scripts/check-copy.ts";
import { build, CTX, PERSON, STAFF, WS } from "./consent-fakes.ts";

const P = "33333333-3333-4333-8333-333333333333";
const REQ = "77777777-7777-4777-8777-777777777777";
const OWNER = "44444444-4444-4444-8444-444444444444";

function fakes(opts: { demo?: boolean; missing?: boolean; already?: boolean } = {}) {
  const calls: string[] = [];
  const store: ErasureStore = {
    erasePerson: async (_ws, id, actor) => {
      calls.push(`erase:${id}:${actor}`);
      if (opts.missing) return null;
      return { alreadyErased: opts.already === true, people: [id], receipts: opts.already ? [] : [{ id: "r1", payloadDigest: "aa" }, { id: "r2", payloadDigest: "bb" }], deleted: { identities: 2 } };
    },
    completeOpenRequests: async (_c, ids, by) => (calls.push(`complete:${ids.join(",")}:${by}`), [REQ]),
    openRequest: async (_c, id, receipt) => {
      calls.push(`request:${id}:${receipt}`);
      return { request: { id: REQ, workspaceId: WS, personId: id, receiptId: receipt, requestedAt: "2026-12-01T09:00:00.000Z", dueAt: "2026-12-31T09:00:00.000Z", completedAt: null, completedBy: null }, created: true };
    },
    getRequest: async (_ws, id) => (id === REQ ? { id: REQ, workspaceId: WS, personId: P, receiptId: null, requestedAt: "", dueAt: "", completedAt: null, completedBy: null } : null),
    openRequests: async () => [],
    personExport: async () => null,
  };
  const ledger: ConsentLedger = {
    append: async () => {
      throw new Error("not used");
    },
    appendMany: async (inputs) => (calls.push(`append:${inputs.map((i) => `${i.kind}/${i.receiptId}/${i.payloadDigest}`).join(",")}`), inputs.map((_, k) => ({ seq: k + 1 }) as ConsentEvent)),
  };
  const checkpoints: CheckpointWriter = { writeIfMoved: async () => (calls.push("checkpoint"), null) };
  const tx = { run: async <T>(ws: string, fn: () => Promise<T>) => (calls.push(`tx:${ws}`), fn()) };
  const service = createErasureService({ tx, store, ledger, checkpoints, isDemoCopy: async () => opts.demo === true });
  return { calls, service, store };
}

test("an owner erasure runs erase_person, then one erased event per receipt, closes the requests and checkpoints, in one transaction", async () => {
  const f = fakes();
  const r = await f.service.eraseAsOwner({ ...CTX, role: "owner" }, P, OWNER);
  assert.ok(r.ok && r.erasedEvents === 2 && !r.alreadyErased);
  assert.deepEqual(f.calls, [`tx:${WS}`, `erase:${P}:${OWNER}`, "append:erased/r1/aa,erased/r2/bb", `complete:${P}:${OWNER}`, "checkpoint"]);
});

test("staff are refused with the reason; a bad id, a missing person and a repeated erasure change nothing", async () => {
  const f = fakes();
  assert.deepEqual(await f.service.eraseAsOwner({ ...CTX, role: "staff" }, P, STAFF), { ok: false, code: "owner_only", message: "Only the owner of the workspace can erase a person. Ask the owner to do it." });
  assert.deepEqual(await f.service.exportPerson({ ...CTX, role: "staff" }, P), { ok: false, code: "owner_only", message: "Only the owner of the workspace can export a person's data. Ask the owner to do it." });
  assert.equal((await f.service.completeRequest({ ...CTX, role: "staff" }, REQ, STAFF)).ok, false);
  assert.equal((await f.service.eraseAsOwner({ ...CTX, role: "owner" }, "not-a-uuid", OWNER)).ok, false);
  assert.deepEqual(f.calls, []);
  assert.equal((await fakes({ missing: true }).service.eraseAsOwner({ ...CTX, role: "owner" }, P, OWNER)).ok, false);
  const again = fakes({ already: true });
  const r = await again.service.eraseAsOwner({ ...CTX, role: "owner" }, P, OWNER);
  assert.ok(r.ok && r.alreadyErased && r.erasedEvents === 0);
  assert.ok(!again.calls.some((c) => c.startsWith("append")));
});

test("instant erasure needs a demo copy; a request completes through the owner; a person actor leaves completed_by empty", async () => {
  assert.equal((await fakes().service.eraseInDemoCopy(CTX, P, `person:${P}`)).ok, false);
  const demo = fakes({ demo: true });
  assert.ok((await demo.service.eraseInDemoCopy(CTX, P, `person:${P}`)).ok);
  assert.ok(demo.calls.includes(`complete:${P}:null`));
  const f = fakes();
  assert.ok((await f.service.completeRequest({ ...CTX, role: "owner" }, REQ, OWNER)).ok);
  assert.ok(f.calls.includes(`erase:${P}:${OWNER}`));
  assert.deepEqual(await f.service.completeRequest({ ...CTX, role: "owner" }, "88888888-8888-4888-8888-888888888888", OWNER), { ok: false, code: "request_not_found", message: "That erasure request is not in this workspace." });
});

const RECEIPT_TOKEN = "receipt-token-0123456789";
async function receiptDeps(demo: boolean) {
  const b = build();
  const [r] = await b.recorder.recordSelfQr(
    { personId: PERSON, noticeVersion: "v1", personal: { name: "Asha", email: "asha@example.com" }, ticks: [{ purpose: "follow_up", channel: "email" }], evidenceRef: "event:e1;form:f1" },
    CTX,
  );
  // The same person on another form: never in this link's export.
  await b.recorder.recordSelfQr({ personId: PERSON, noticeVersion: "v1", personal: { name: "Asha" }, ticks: [{ purpose: "event_updates", channel: "email" }], evidenceRef: "event:e2;form:f2" }, CTX);
  const f = fakes({ demo });
  return {
    f,
    r,
    deps: {
      resolver: { resolve: async (_k: string, h: Buffer) => (h.equals(hashToken(RECEIPT_TOKEN)) ? { workspaceId: WS, targetId: r.id } : null) },
      receiptById: async (_ws: string, id: string) => (id === r.id ? r : null),
      business: async () => ({ name: "Asha Traders", grievanceContact: "grievance@asha-traders.example.com", signingKeyId: "k1", ctx: CTX }),
      service: f.service,
      consent: b.store,
      holder: {
        // The person's record also holds a second email and a phone that this form never carried.
        candidates: async () => ({ name: "Asha", organisation: "Asha Traders", emails: ["asha@example.com", "asha.private@example.com"], phones: ["+919999901099"] }),
        ledgerTip: async () => ({ head: { seq: 2, hash: "22" }, latestCheckpoint: null }),
      },
      isDemoCopy: async () => demo,
    },
  };
}

function exportData(r: SignedReceipt): PersonExportData {
  const { fieldSalts: _s, ...pub } = r;
  return {
    person: { id: PERSON, displayName: "Asha Rao", title: null, organisation: "Asha Traders", status: "active", minorFlag: false, createdAt: "2026-12-01T09:00:00.000Z" },
    people: [PERSON],
    identities: [{ kind: "email", value: "asha@example.com", verified: false }],
    facts: [{ id: "f1", kind: "role", value: "Buyer", quote: "I buy for the store", status: "confirmed", confidence: "high", sourceRef: null, createdAt: "2026-12-01T09:00:00.000Z" }],
    interactions: [{ id: "i1", channel: "email", direction: "inbound", occurredAt: "2026-12-01T09:00:00.000Z", summary: "Asked for a quote" }],
    drafts: [{ id: "d1", channel: "email", purpose: "follow_up", status: "waiting", body: "Hello", createdAt: "2026-12-01T09:00:00.000Z", outcome: null }],
    reminders: [
      { title: "Call Asha Rao", kind: "call", note: "Ask about the Diwali order", dueOn: "2026-12-03", snoozedUntil: null, state: "done", createdAt: "2026-12-01T09:00:00.000Z", doneAt: "2026-12-02T09:00:00.000Z" },
      { title: "Follow up with Asha Rao", kind: "follow_up", note: null, dueOn: "2026-12-05", snoozedUntil: "2026-12-08", state: "open", createdAt: "2026-12-01T10:00:00.000Z", doneAt: null },
    ],
    receipts: [pub],
    events: [{ id: "e1", workspaceId: WS, receiptId: r.id, seq: 1, kind: "granted", at: "2026-12-01T09:00:00.000Z", actor: `person:${PERSON}`, payloadDigest: r.payloadDigest, prevHash: "00", hash: "11" }],
    ledger: { head: { seq: 1, hash: "11" }, latestCheckpoint: null },
  };
}

test("the receipt holder's export holds only what the link's receipts record: no facts, interactions or other values (CR1-R42.2, N-07)", async () => {
  const { deps, r } = await receiptDeps(false);
  const out = await receiptExportAction(deps, RECEIPT_TOKEN);
  assert.ok(out.ok);
  const body = JSON.parse(out.body);
  assert.deepEqual(Object.keys(body).sort(), ["business", "events", "fullCopy", "generatedAt", "given", "ledger", "receipts", "scope", "version"]);
  assert.equal(body.version, 2);
  assert.deepEqual(body.receipts.map((x: { id: string }) => x.id), [r.id], "only the link's own form");
  assert.deepEqual(body.events.map((e: { receiptId: string }) => e.receiptId), [r.id]);
  assert.deepEqual(Object.keys(body.events[0]).sort(), ["at", "hash", "kind", "payloadDigest", "prevHash", "receiptId", "seq"]);
  // Values only when the receipt's salted hash proves they were given on this form.
  assert.deepEqual(body.given, { name: "Asha", email: "asha@example.com" });
  for (const absent of ["asha.private@example.com", "+919999901099", "\"facts\"", "\"interactions\"", "\"identities\"", "\"organisation\""]) {
    assert.equal(out.body.includes(absent), false, absent);
  }
  assert.equal(body.receipts[0].fieldSalts, undefined);
  assert.equal(body.receipts[0].capturedBy, undefined);
  assert.equal(body.receipts[0].workspaceId, undefined);
  assert.ok(body.receipts[0].fieldHashes.name && body.receipts[0].signature && body.receipts[0].payloadDigest);
  assert.deepEqual(body.ledger, { head: { seq: 2, hash: "22" }, latestCheckpoint: null });
  assert.equal(body.fullCopy, "For a full copy of everything held about you, ask the business at grievance@asha-traders.example.com.");
  assert.equal(fullCopySentence(null), "For a full copy of everything held about you, ask the business directly.");
  assert.equal((await receiptExportAction(deps, "unknown-token-xxxxxxxx")).ok, false);
  assert.deepEqual(checkText("src/modules/erasure/index.ts", [body.scope, body.fullCopy].join("\n")), []);
});

test("holderExport drops salts, member ids and events of other receipts, and keeps the events in seq order", () => {
  const b = build();
  const r = b.signer.buildAndSign({ workspaceId: WS, personId: PERSON, purpose: "follow_up", channel: "email", basis: "consent", method: "self_qr", noticeVersion: "v1", capturedAt: new Date(0), personal: { name: "x" } }, CTX);
  const ev = (seq: number, receiptId: string): ConsentEvent => ({ id: `e${seq}`, workspaceId: WS, receiptId, seq, kind: "granted", at: "2026-12-01T09:00:00.000Z", actor: "a", payloadDigest: "aa", prevHash: "00", hash: "11" });
  const out = holderExport({ business: "B", grievanceContact: null, receipts: [r], events: [ev(5, r.id), ev(2, r.id), ev(3, "someone-else")], given: {}, ledger: { head: null, latestCheckpoint: null } }, new Date(0));
  assert.deepEqual(out.events.map((e) => e.seq), [2, 5]);
  assert.equal("fieldSalts" in out.receipts[0], false);
  assert.equal(out.generatedAt, "1970-01-01T00:00:00.000Z");
});

test("Erase my personal details: instant in a demo copy, a dated request elsewhere, and fixed words for each (CR1-R42.3, CR1-R42.4)", async () => {
  const demo = await receiptDeps(true);
  assert.deepEqual(await receiptEraseAction(demo.deps, RECEIPT_TOKEN), { location: `/c/r/${RECEIPT_TOKEN}?erased=1` });
  const real = await receiptDeps(false);
  assert.deepEqual(await receiptEraseAction(real.deps, RECEIPT_TOKEN), { location: `/c/r/${RECEIPT_TOKEN}?erasure_requested=1&due=2026-12-31` });
  assert.ok(real.f.calls.some((c) => c.startsWith(`request:${PERSON}:`)));
  assert.ok(!real.f.calls.some((c) => c.startsWith("erase:")), "nothing erased outside a demo copy");
  assert.deepEqual(await receiptEraseAction(real.deps, "unknown-token-xxxxxxxx"), { location: "/" });

  assert.equal(receiptErasureNotice({ erasure_requested: "1", due: "2026-12-31" })?.text, "We recorded your request to erase your personal details. The business must complete it by 31 December 2026, within 30 days.");
  assert.equal(receiptErasureNotice({ erased: "1" })?.kind, "erased");
  for (const bad of [{}, { erasure_requested: "1" }, { erasure_requested: "1", due: "<b>soon</b>" }, { erasure_requested: "1", due: "2026-13-45" }, { erased: "yes" }]) {
    assert.equal(receiptErasureNotice(bad), null, JSON.stringify(bad));
  }
  const texts = [receiptErasureNotice({ erased: "1" })?.text ?? "", receiptErasureNotice({ erasure_requested: "1", due: "2026-12-31" })?.text ?? "", ...[
    "completed", "erasure_owner_only", "erasure_not_found", "erasure_failed",
  ].map((c) => erasureResultText(c) ?? "")];
  assert.deepEqual(checkText("src/views/erasure.ts", texts.join("\n")), []);
  assert.equal(erasureResultText("<script>"), null);
});

test("Complete erasure and the owner export map results to fixed redirects and statuses", async () => {
  const f = fakes();
  assert.deepEqual(await completeErasureAction({ ...CTX, role: "staff" }, STAFF, REQ, f.service), { location: "/?error=erasure_owner_only" });
  assert.deepEqual(await completeErasureAction({ ...CTX, role: "owner" }, OWNER, REQ, f.service), { location: "/?erasure=completed" });
  assert.deepEqual(await completeErasureAction({ ...CTX, role: "owner" }, OWNER, "88888888-8888-4888-8888-888888888888", f.service), { location: "/?error=erasure_not_found" });
  const staff = await ownerExportAction({ ...CTX, role: "staff" }, P, f.service);
  assert.equal(!staff.ok && staff.status, 403);
  const missing = await ownerExportAction({ ...CTX, role: "owner" }, P, f.service);
  assert.equal(!missing.ok && missing.status, 404);
});

test("open requests show who, when it is due, whether it is overdue, and the Complete erasure action", () => {
  const v = erasureRequestViews([{ id: REQ, personId: P, personName: "Asha Rao", requestedAt: "2026-11-01T09:00:00.000Z", dueAt: "2026-12-01T09:00:00.000Z" }], new Date("2026-12-02T00:00:00.000Z"));
  assert.deepEqual(v, [{ id: REQ, personId: P, who: "Asha Rao", requested: "1 Nov at 14:30", due: "1 Dec at 14:30", overdue: true, completeAction: `/api/erasure/${REQ}/complete`, completeLabel: "Complete erasure" }]);
});

test("the printable export lists every section in words, never salts, and says when a person was erased (AC-R40.8)", async () => {
  const b = build();
  const r = b.signer.buildAndSign({ workspaceId: WS, personId: PERSON, purpose: "follow_up", channel: "email", basis: "consent", method: "self_qr", noticeVersion: "v1", capturedAt: new Date("2026-12-01T09:00:00Z"), personal: { name: "Asha" } }, CTX);
  const d = exportData(r);
  const page = personExportPage(d, new Date("2026-12-02T10:00:00.000Z"));
  assert.equal(page.title, "Data held about Asha Rao");
  assert.deepEqual(page.sections.map((s) => s.id), ["person", "identities", "receipts", "events", "facts", "interactions", "drafts", "reminders", "ledger"]);
  // CR2-R11.3 (W5-06): each reminder in words, in the format of the other sections.
  const reminders = page.sections.find((s) => s.id === "reminders");
  assert.equal(reminders?.heading, "Reminders");
  assert.deepEqual(reminders?.items, [
    [
      { label: "Reminder", value: "Call Asha Rao" },
      { label: "Note", value: "Ask about the Diwali order" },
      { label: "Due", value: "3 Dec 2026" },
      { label: "State", value: "Done" },
      { label: "Created", value: "1 Dec 2026, 14:30 IST" },
      { label: "Done", value: "2 Dec 2026, 14:30 IST" },
    ],
    [
      { label: "Reminder", value: "Follow up with Asha Rao" },
      { label: "Note", value: "No note" },
      { label: "Due", value: "5 Dec 2026" },
      { label: "State", value: "Open, snoozed until 8 Dec 2026" },
      { label: "Created", value: "1 Dec 2026, 15:30 IST" },
      { label: "Done", value: "Not done" },
    ],
  ]);
  assert.equal(personExportPage({ ...d, reminders: [] }, new Date()).sections.find((s) => s.id === "reminders")?.empty, "No reminder is held.");
  const all = JSON.stringify(page);
  assert.ok(all.includes("asha@example.com") && all.includes("I buy for the store") && all.includes(r.payloadDigest));
  assert.equal(all.includes(Object.values(r.fieldSalts ?? {})[0] ?? "no-salt"), false, "no salt");
  assert.equal(page.jsonFilename, "person-export-33333333-2026-12-02.json");
  assert.equal(page.legal, "Not legal advice.");
  const erased = personExportPage({ ...d, person: { ...d.person, displayName: "[erased]", status: "erased" }, identities: [] }, new Date());
  assert.match(erased.lede, /^This person was erased/);
  assert.equal(erased.sections.find((s) => s.id === "identities")?.items.length, 0);
  assert.equal(valueText({ a: 1 }), '{"a":1}');
  assert.equal(valueText("x"), "x");
  assert.deepEqual(checkText("src/views/person-export.ts", [page.lede, erased.lede, ...page.sections.map((s) => s.empty)].join("\n")), []);
});

test("an erased receipt is shown as erased, and the ledger list names the erased events", async () => {
  const b = build();
  const [r] = await b.recorder.recordSelfQr({ personId: PERSON, noticeVersion: "v1", personal: { name: "Asha" }, ticks: [{ purpose: "follow_up", channel: "email" }] }, CTX);
  await b.ledger.append({ kind: "erased", actor: OWNER, receiptId: r.id, payloadDigest: r.payloadDigest }, CTX);
  const events = await b.store.allEvents(WS);
  assert.equal(receiptState(r, [r], events), "erased");
  assert.deepEqual(ledgerEvents(events, [r]).map((e) => e.what), ["Erased", "Agreed"]);
  assert.deepEqual(await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX), { allowed: false, reason: "this person's details were erased" });
  assert.deepEqual(await b.verifier.verifyStored(CTX), { ok: true, keysTrusted: true }, "an erased event keeps the chain valid");
});

test("the JSON verify path answers { ok, brokenAt, reason } in plain words for an edited copy, owner only (CR1-R39.2, CR1-R39.3)", async () => {
  const b = build();
  for (let i = 0; i < 3; i++) await b.recorder.recordCardGiven({ personId: PERSON, channel: "email", noticeVersion: "v1", personal: { name: `n${i}` }, capturedBy: STAFF }, CTX);
  const exp = await b.exporter.export(CTX);
  const post = (copy: unknown) => {
    const text = JSON.stringify(copy);
    return verifyPostedCopy("owner", WS, b.keys, text, Buffer.byteLength(text));
  };
  const ok = post(exp);
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.body.ok, ok.body.brokenAt], [true, null]);
  const purpose = structuredClone(exp);
  purpose.events[1].kind = "withdrawn";
  assert.deepEqual(post(purpose).body, { ok: false, brokenAt: 2, reason: "The payload of seq 2 changed: its hash no longer matches what it records.", kind: "hash" });
  const removed = structuredClone(exp);
  removed.events.splice(0, 1);
  assert.deepEqual(post(removed).body, { ok: false, brokenAt: 1, reason: "The copy starts at seq 2, so seq 1 was removed.", kind: "order" });
  // A copy for this workspace re-signed with another key fails: its keys are pinned to this workspace's.
  const { createKeyService } = await import("../../src/platform/keys/index.ts");
  const forged = structuredClone(exp);
  forged.publicKeys.k1 = createKeyService("another-master-key-not-a-secret").publicKey(WS, "k1").export({ type: "spki", format: "pem" }).toString();
  assert.equal(post(forged).body.ok, true, "the copy's own keys are ignored for this workspace: its signatures still match the real key");
  assert.deepEqual(verifyPostedCopy("staff", WS, b.keys, "{}", 2), { status: 403, body: { ok: false, brokenAt: null, reason: "This page is for the owner of the workspace. Ask the owner to open it." } });
  assert.equal(verifyPostedCopy("owner", WS, b.keys, "[", 1).status, 400);
  assert.equal(verifyPostedCopy("owner", WS, b.keys, "{}", 1).status, 400);
  assert.equal(verifyPostedCopy("owner", WS, b.keys, "", 11 * 1024 * 1024).status, 413);
  for (const k of ["checkpoint_truncated", "checkpoint_mismatch", "checkpoint_signature", "checkpoint_malformed"] as const) {
    assert.equal(breakCodeOf({ ok: false, firstBreakSeq: 1, reason: "", kind: k, plain: "" }), k);
    assert.ok(BREAK_REASONS[k].length > 0);
  }
});
