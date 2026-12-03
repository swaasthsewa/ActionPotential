// The owner's exports and print pages, pure parts (CR-02 W2-H3, W2-H4): CR2-R28.1 (people, pipeline and audience tables;
// erased people listed with no personal field; withdrawn people listed with their status and without phone or email; owner
// only before any read; one audit row with the kind and row count only; the download headers) and CR2-R28.2 (the receipt
// sheet's hashes, its signature checked against the workspace's key bundle, the verify QR to the signed-in /verify page; the
// event packet's recap and pipeline). Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { createReceiptSigner } from "../../src/modules/consent/receipt/index.ts";
import {
  audienceRows,
  audienceTable,
  csvHeaders,
  dayText,
  ERASED_NAME,
  exportFilename,
  peopleTable,
  pipelineTable,
  runExport,
  valueWords,
  type ExportDeps,
  type PeopleExportRow,
  type PipelineExportRow,
} from "../../src/views/exports.ts";
import { exportAction } from "../../src/views/campaign-actions.ts";
import { bundleKey, eventPacketView, receiptPrintView, signatureView, VERIFY_SIGNED_IN_NOTE } from "../../src/views/export-print.ts";
import { recapMetrics, staffRecap, staffRecapView, eventRecap } from "../../src/views/event-recap.ts";
import { BOM } from "../../src/views/export-csv.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const OWNER = "77777777-7777-4777-8777-777777777777";
const pid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const person = (over: Partial<PeopleExportRow>): PeopleExportRow => ({
  id: pid(1),
  name: "Asha Rao",
  status: "active",
  organisation: "Rao Traders",
  phone: "+919999901234",
  email: "asha@example.com",
  stage: "quoted",
  lastInteractionAt: "2026-03-11T20:00:00.000Z",
  createdAt: "2026-03-01T05:00:00.000Z",
  ...over,
});

test("people: erased people carry no personal field; withdrawn people keep name and status but no phone or email (CR2-R28.1)", () => {
  const t = peopleTable([
    person({}),
    person({ id: pid(2), name: "[erased]", status: "erased", organisation: "Gone Ltd", phone: "+919999905555", email: "gone@example.com" }),
    person({ id: pid(3), name: "Ravi Kumar", status: "withdrawn", phone: "+919999906666", email: "ravi@example.com", stage: null }),
  ]);
  assert.deepEqual(t.header, ["Name", "Organisation", "Phone", "Email", "Status", "Deal stage", "Last message", "Added on"]);
  assert.deepEqual(t.rows[0], ["Asha Rao", "Rao Traders", "+919999901234", "asha@example.com", "Active", "Quoted", "2026-03-12", "2026-03-01"]);
  assert.deepEqual(t.rows[1], [ERASED_NAME, "", "", "", "Erased", "", "", ""]);
  assert.deepEqual(t.rows[2], ["Ravi Kumar", "Rao Traders", "", "", "Withdrawn: do not contact", "No deal", "2026-03-12", "2026-03-01"]);
  const all = JSON.stringify(t.rows);
  for (const leaked of ["Gone Ltd", "+919999905555", "gone@example.com", "+919999906666", "ravi@example.com"]) assert.ok(!all.includes(leaked), leaked);
});

test("pipeline: rupee values, whether a quote states them, the won value, erased people anonymous", () => {
  const deal = (over: Partial<PipelineExportRow>): PipelineExportRow => ({
    id: "o1",
    personName: "Asha Rao",
    personStatus: "active",
    organisation: "Rao Traders",
    stage: "quoted",
    valueMinor: 8_800_000,
    currency: "INR",
    closedValueMinor: null,
    quoted: true,
    lastActivityAt: "2026-03-10T00:00:00.000Z",
    ...over,
  });
  const t = pipelineTable([deal({}), deal({ stage: "won", closedValueMinor: 9_000_000, quoted: false }), deal({ personStatus: "erased", personName: "[erased]", organisation: "X" }), deal({ valueMinor: null })]);
  assert.deepEqual(t.rows[0], ["Asha Rao", "Rao Traders", "Quoted", "₹88,000", "yes", "", "2026-03-10", "Active"]);
  assert.deepEqual(t.rows[1], ["Asha Rao", "Rao Traders", "Won", "₹88,000", "no", "₹90,000", "2026-03-10", "Active"]);
  assert.deepEqual(t.rows[2]?.slice(0, 2), [ERASED_NAME, ""]);
  assert.deepEqual(t.rows[3]?.slice(3, 5), ["", ""]);
  assert.equal(valueWords(150_000_00, "INR"), "₹1,50,000");
  assert.equal(valueWords(50_000, "USD"), "USD 500.00");
  assert.equal(valueWords(null, null), "");
});

test("audience: eligible first, the reason in plain words", () => {
  const rows = audienceRows(
    { eligible: [{ id: pid(1), name: "Asha" }], excluded: [{ personId: pid(2), reason: "withdrawn" }, { personId: pid(3), reason: "no_basis" }] },
    new Map([
      [pid(2), { name: "Ravi", status: "withdrawn" as const }],
      [pid(3), { name: "[erased]", status: "erased" as const }],
    ]),
  );
  const t = audienceTable(rows, { purpose: "marketing_email", channel: "email" });
  assert.deepEqual(t.rows, [
    ["Asha", "Active", "yes", ""],
    ["Ravi", "Withdrawn: do not contact", "no", "withdrawn"],
    [ERASED_NAME, "Erased", "no", "no marketing opt-in"],
  ]);
});

function exportFakes() {
  const audit: unknown[] = [];
  const reads: string[] = [];
  let tx = 0;
  const deps: ExportDeps = {
    inTransaction: async (_ws, fn) => {
      tx++;
      try {
        return await fn();
      } finally {
        tx--;
      }
    },
    people: async () => {
      reads.push("people");
      assert.equal(tx, 1);
      return [person({}), person({ id: pid(2), name: "=HYPERLINK(\"http://bad.example\")" })];
    },
    pipeline: async () => {
      reads.push("pipeline");
      return [];
    },
    audience: async (_ws, spec) => {
      reads.push(`audience:${spec.purpose}`);
      return [{ name: "Asha", status: "active", eligible: true, reason: null }];
    },
    audit: async (ws, actor, kind, rows) => {
      assert.equal(tx, 1, "the audit row is in the export's transaction");
      audit.push({ ws, actor, kind, rows });
    },
    today: async () => "2026-03-12",
  };
  return { deps, audit, reads };
}

test("runExport: owner only before any read; one audit row with the kind and row count only; the CSV is safe (CR2-R28.1, CR2-P10)", async () => {
  const f = exportFakes();
  assert.deepEqual(await runExport(f.deps, { workspaceId: WS, memberId: OWNER, role: "staff" }, { kind: "people" }), { ok: false, code: "owner_only" });
  assert.deepEqual(f.reads, []);
  assert.deepEqual(f.audit, []);
  const r = await runExport(f.deps, { workspaceId: WS, memberId: OWNER, role: "owner" }, { kind: "people" });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.file.filename, "people-2026-03-12.csv");
  assert.equal(r.file.rows, 2);
  assert.ok(r.file.body.startsWith(`${BOM}Name,Organisation,Phone,Email,Status`));
  assert.ok(r.file.body.includes(`"'=HYPERLINK(""http://bad.example"")"`), "the formula is prefixed and quoted");
  assert.ok(r.file.body.includes("'+919999901234"), "a + phone is prefixed");
  assert.deepEqual(f.audit, [{ ws: WS, actor: OWNER, kind: "people", rows: 2 }]);
  assert.equal(exportFilename("pipeline", "2026-03-12"), "pipeline-2026-03-12.csv");
  assert.deepEqual(csvHeaders("a b\".csv"), { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="a_b_.csv"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  assert.equal(dayText("2026-03-11T20:00:00.000Z"), "2026-03-12");
});

test("exportAction: unknown kinds, staff, a campaign of another workspace and a bad filter are refused", async () => {
  const f = exportFakes();
  const owner = { workspaceId: WS, memberId: OWNER, role: "owner" };
  const get = (o: Record<string, string>) => (k: string) => o[k];
  const deps = { ...f.deps, campaignSpec: async (_ws: string, id: string) => (id === pid(9) ? { purpose: "event_updates" as const, channel: "whatsapp" as const, filter: {} } : null) };
  assert.deepEqual(await exportAction(deps, owner, "secrets", get({})), { status: 404, text: "There is no such export." });
  assert.deepEqual(await exportAction(deps, { ...owner, role: "staff" }, "people", get({})), { status: 403, text: "Only the owner can download exports." });
  assert.deepEqual(await exportAction(deps, owner, "audience", get({ campaign: pid(8) })), { location: "/campaigns?error=not_found" });
  assert.deepEqual(await exportAction(deps, owner, "audience", get({ purpose: "x", channel: "email" })), { location: "/campaigns/new?error=purpose" });
  const a = await exportAction(deps, owner, "audience", get({ campaign: pid(9) }));
  assert.ok("file" in a && a.file.filename === "audience-2026-03-12.csv");
  const b = await exportAction(deps, owner, "audience", get({ purpose: "marketing_email", channel: "email", event: "" }));
  assert.ok("file" in b);
  assert.deepEqual(f.reads, ["audience:event_updates", "audience:marketing_email"]);
  assert.equal(f.audit.length, 2);
});

// ─── Print pages ───

const MASTER = ["test-master-key", "not-a-secret", "w2h4"].join("-");

function signed() {
  const keys = createKeyService(MASTER);
  const r = createReceiptSigner({ keys, signingKeyId: "k1" }).buildAndSign(
    {
      workspaceId: WS,
      personId: pid(1),
      purpose: "marketing_email",
      channel: "email",
      basis: "consent",
      method: "self_qr",
      noticeVersion: "v1",
      capturedAt: new Date("2026-03-12T08:35:00.000Z"),
      evidenceRef: "event:x;form:1",
      personal: { name: "Asha Rao", email: "asha@example.com" },
    },
    { workspaceId: WS },
  );
  const x = keys.publicKey(WS, "k1").export({ format: "jwk" }).x as string;
  return { r, bundle: { keyId: "k1", publicKey: x, checkpoints: [] } };
}

test("signatureView: valid, changed, signed with an earlier key, or not checked", () => {
  const { r, bundle } = signed();
  assert.ok(bundleKey(bundle.publicKey));
  assert.equal(bundleKey("not a key"), null);
  assert.equal(signatureView(r, bundle).state, "valid");
  assert.equal(signatureView({ ...r, purpose: "follow_up" }, bundle).state, "invalid");
  assert.equal(signatureView(r, { ...bundle, keyId: "k2" }).state, "other_key");
  assert.equal(signatureView(r, null).state, "unchecked");
  assert.equal(signatureView(r, { ...bundle, publicKey: "A".repeat(43) }).state, "invalid");
  // CR-02 W3-L8 (CR2-R42.2): after a key rotation the bundle carries the earlier key, and the receipt still checks as valid.
  const rotated = { ...bundle, keyId: "k20261204-1a2b3c4d", publicKey: "A".repeat(43), earlierKeys: [{ keyId: "k1", publicKey: bundle.publicKey }] };
  const v = signatureView(r, rotated);
  assert.equal(v.state, "valid");
  assert.match(v.detail, /which this workspace used before it moved to key k20261204-1a2b3c4d/);
  assert.equal(signatureView({ ...r, purpose: "follow_up" }, rotated).state, "invalid");
  assert.equal(signatureView(r, { ...rotated, earlierKeys: [{ keyId: "k0", publicKey: bundle.publicKey }] }).state, "other_key");
});

test("receiptPrintView: hashes and field hashes, never the personal values; the QR opens the signed-in /verify page (D2)", () => {
  const { r, bundle } = signed();
  const v = receiptPrintView(
    r,
    [{ id: "e1", workspaceId: WS, receiptId: r.id, seq: 7, kind: "granted", at: "2026-03-12T08:35:00.000Z", actor: "visitor", payloadDigest: r.payloadDigest, prevHash: "", hash: "ab".repeat(32) }],
    { name: "Asha Rao", status: "active" },
    "Rao Stationers",
    bundle,
    "https://app.example.test/",
  );
  assert.equal(v.title, "Consent receipt: News and offers by email");
  assert.equal(v.person, "Asha Rao (Active)");
  assert.deepEqual(v.hashes.map((h) => h.value), [r.payloadDigest, r.signature, "k1"]);
  assert.deepEqual(v.fieldHashes.map((h) => h.label), ["email", "name"]);
  assert.equal(v.events[0]?.prevHash, "Genesis");
  assert.equal(v.events[0]?.when, "12 Mar 2026, 14:05");
  assert.equal(v.signature.label, "Signature valid");
  assert.equal(v.verifyUrl, "https://app.example.test/verify");
  assert.equal(v.verifyNote, VERIFY_SIGNED_IN_NOTE);
  assert.match(v.verifyNote, /nothing about this receipt is public/);
  const text = JSON.stringify(v);
  assert.ok(!text.includes("asha@example.com"), "the email is never printed");
  // An erased person's receipt names no one.
  assert.equal(receiptPrintView(r, [], { name: "[erased]", status: "erased" }, null, null, "https://app.example.test").person, ERASED_NAME);
});

test("eventPacketView: the recap, the staff table and the event's pipeline with honest values", () => {
  const recap = recapMetrics(eventRecap({ captureSeconds: [8, 9, 10], cardsCaptured: 3, capturedPersonIds: ["a", "b"], selfQrPersonIds: ["a"] }));
  const staff = staffRecapView(staffRecap({ members: [{ id: "m1", email: "rep@example.com" }], captures: [{ memberId: "m1", agreement: "card_given", minor: false, guardianRequest: false }], approvedDrafts: [], quoted: { minor: 8_800_000, deals: 1 } }));
  const v = eventPacketView({ name: "Pune expo", startsOn: "2026-03-10", endsOn: "2026-03-12", venue: "Hall 2" }, recap, staff, [
    { id: "o1", personName: "Asha Rao", personStatus: "active", organisation: "Rao Traders", stage: "quoted", valueMinor: 8_800_000, currency: "INR", closedValueMinor: null, quoted: true, lastActivityAt: null },
    { id: "o2", personName: "Ravi", personStatus: "withdrawn", organisation: null, stage: "won", valueMinor: 100_00, currency: "INR", closedValueMinor: 200_00, quoted: false, lastActivityAt: null },
    { id: "o3", personName: "Meera", personStatus: "active", organisation: null, stage: "new", valueMinor: null, currency: null, closedValueMinor: null, quoted: false, lastActivityAt: null },
  ]);
  assert.equal(v.title, "Event packet: Pune expo");
  assert.equal(v.when, "2026-03-10 to 2026-03-12 · Hall 2");
  assert.equal(v.metrics.length, 3);
  assert.equal(v.staff.quoted.value, "Quoted value ₹88,000");
  assert.equal(v.pipeline.sentence, "3 deals with the people met at this event, 2 open.");
  assert.deepEqual(v.pipeline.rows.map((r) => r.value), ["₹88,000 (stated in a quote)", "₹200 (not stated in a quote)", "No value yet"]);
  assert.equal(v.pipeline.rows[1]?.status, "Withdrawn: do not contact");
  assert.equal(eventPacketView({ name: "X", startsOn: null, endsOn: null, venue: null }, [], staff, []).pipeline.sentence, "No deal yet with the people met at this event.");
});
