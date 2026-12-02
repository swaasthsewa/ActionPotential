// Stitch_Board and lens view-models (CR-01 tasks 25.1, 25.2, 27.1): CR1-R33.1 to CR1-R33.6, CR1-R35.1 to CR1-R35.3,
// AC-R34.13, OD-U. Also the WhatsApp line references the board reads (src/modules/imports/line-ref.ts). Pure, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  auditLensView,
  basisPill,
  gateState,
  GUARDIAN_FOLLOW_UP,
  lensLinks,
  MINOR_NO_REVIVAL,
  mailSubject,
  parseLens,
  provenanceText,
  shortKeyId,
  stitchView,
  summaryLine,
  traceSentence,
  type AuditRecord,
  type ReceiptRecord,
  type StitchRecord,
} from "../../src/views/stitch.ts";
import { decodeLineRef, encodeLineRef, lineOfQuote } from "../../src/modules/imports/line-ref.ts";
import { chatWindows } from "../../src/modules/imports/index.ts";
import { parse } from "../../src/modules/import-whatsapp/index.ts";
import type { MergeSnapshotRecord } from "../../src/views/unstitch.ts";
import type { ExtractedCard } from "../../src/modules/cards/index.ts";

const P = "01936a1e-0000-7000-8000-000000000001";
const CHAT = "01936a1e-0000-7000-8000-0000000000c1";
const MAIL = "01936a1e-0000-7000-8000-0000000000m1".replace("m", "a");
const NOW = "2026-12-10T06:00:00.000Z";

const chatText = [
  "[2026-11-01 10:00] Meera Kapoor: Good morning",
  "[2026-11-01 10:02] You: Morning Meera",
  "[2026-11-01 10:05] Meera Kapoor: Priya Nair ka number +91 99999 01077 hai, Pune mein unki bookshop hai",
].join("\n");
const mailText = "From: priya.nair@nair-books.example.com\nDate: 2026-11-03\nSubject: Bulk chart paper order\n\nWe need 500 sheets. Your quote of Rs 48,500 works for us.";

const receipt = (over: Partial<ReceiptRecord> = {}): ReceiptRecord => ({
  id: "r1",
  purpose: "follow_up",
  channel: "whatsapp",
  basis: "consent",
  method: "self_qr",
  keyId: "demo-0123456789abcdef01234567",
  capturedAt: "2026-11-20T05:00:00.000Z",
  eventName: "Mumbai Expo",
  note: null,
  grantedSeq: 4,
  purposeWithdrawnSeq: null,
  seqs: [4],
  ...over,
});

const merge = (over: Partial<MergeSnapshotRecord> = {}): MergeSnapshotRecord => ({
  id: "01936a1e-0000-5000-8000-0000000000e1",
  domainId: "merge_p_x",
  seq: 1,
  rule: "shared_email",
  value: "priya.nair@nair-books.example.com",
  status: "applied",
  at: "2026-11-04T00:00:00.000Z",
  survivorUuid: P,
  mergedUuid: "01936a1e-0000-5000-8000-0000000000d1",
  survivorDomainId: P,
  mergedDomainId: "p_x",
  survivorName: "Priya Nair",
  mergedName: "Priya Nair",
  ...over,
});

const CARD: ExtractedCard = {
  cardId: "cap1",
  name: { value: "Priya Nair", confidence: 0.97, regionId: "r1", box: { x: 0.08, y: 0.12, width: 0.8, height: 0.1 } },
  title: { value: "Founder", confidence: 0.88, regionId: "r2", box: { x: 0.08, y: 0.25, width: 0.8, height: 0.1 } },
  organisation: { value: "Nair Books", confidence: 0.93, regionId: "r3", box: { x: 0.08, y: 0.38, width: 0.8, height: 0.1 } },
  phones: [{ value: "+91 99999 01077", confidence: 0.95, regionId: "r4", box: { x: 0.08, y: 0.51, width: 0.8, height: 0.1 } }],
  emails: [],
  website: null,
  address: null,
  other: [],
};

const record = (over: Partial<StitchRecord> = {}): StitchRecord => ({
  personId: P,
  name: "Priya Nair",
  organisation: "Nair Books",
  items: [
    { id: CHAT, kind: "whatsapp", occurredAt: "2026-11-01T10:00:00.000Z", text: chatText, rawRef: "lines:410-412", mentions: ["Priya Nair ka number +91 99999 01077 hai, Pune mein unki bookshop hai"] },
    { id: MAIL, kind: "mail", occurredAt: "2026-11-03T00:00:00.000Z", text: mailText, rawRef: null, mentions: null },
  ],
  facts: [
    { id: "f1", kind: "price", value: "Rs 48,500", quote: "Your quote of Rs 48,500 works for us.", sourceRef: MAIL.replace(/-/g, ""), confidence: "high", status: "proposed", simulated: true, aiPurpose: "email_extract", aiModel: "simulator" },
    { id: "f2", kind: "phone", value: "+919999901077", quote: "Priya Nair ka number +91 99999 01077 hai", sourceRef: CHAT.replace(/-/g, ""), confidence: "medium", status: "proposed", simulated: false, aiPurpose: null, aiModel: null },
    // Meera's own words in the same chat are not Priya's: the chat only names her.
    { id: "f3", kind: "need", value: "chart paper", quote: "Morning Meera", sourceRef: CHAT.replace(/-/g, ""), confidence: "high", status: "proposed", simulated: true, aiPurpose: "chat_extract", aiModel: "simulator" },
    { id: "f4", kind: "promise_due", value: "2026-12-01", quote: "Your quote of Rs 48,500 works for us.", sourceRef: MAIL, confidence: null, status: "proposed", simulated: false, aiPurpose: "email_extract", aiModel: "anthropic.example-v1" },
    { id: "f5", kind: "objection", value: "budget", quote: "We need 500 sheets.", sourceRef: MAIL, confidence: "low", status: "proposed", simulated: false, aiPurpose: "email_extract", aiModel: null },
  ],
  card: { captureId: "cap1", eventName: "Pune Book Fair", capturedAt: "2026-10-30T00:00:00.000Z", card: CARD, fields: { name: "Priya Nair", title: "Founder", organisation: "Nair Books" }, hasPhoto: true, simulated: true, reviewedAt: null },
  receipts: [receipt()],
  gate: { decisions: [{ channel: "whatsapp", allowed: true, reason: null }, { channel: "email", allowed: false, reason: "no consent receipt for this channel" }], minor: false },
  merges: [merge()],
  joinedIds: [P, "01936a1e-0000-5000-8000-0000000000d1"],
  deal: { valueMinor: 4_850_000, lastActivityAt: "2026-10-20T06:00:00.000Z" },
  stallWindowDays: 30,
  now: NOW,
  ...over,
});

const OWNER = { role: "owner" as const, demo: true };

test("the header: name and organisation, the basis pill, the Simulated tag and the summary line (CR1-R33.1, OD-U)", () => {
  const v = stitchView(record(), OWNER);
  assert.equal(v.title, "Priya Nair · Nair Books");
  assert.equal(v.initials, "PN");
  assert.deepEqual(v.basis, { label: "Basis: consent + booth QR", tone: "leaf" });
  assert.equal(v.simulated, true);
  assert.equal(v.summary, "4 sources stitched into 1 timeline · Stalled 51 days · Quoted ₹48,500");
  assert.equal(summaryLine(1, { valueMinor: null, lastActivityAt: "2026-12-09T00:00:00.000Z" }, 30, new Date(NOW)), "1 source stitched into 1 timeline");
});

test("one node per source kind in the D3 order, each with its label, raw line and vein (CR1-R33.2)", () => {
  const v = stitchView(record(), OWNER);
  assert.deepEqual(v.sources.map((s) => [s.kind, s.label]), [
    ["card", "Card read at Pune Book Fair"],
    ["whatsapp", "WhatsApp export, line 412"],
    ["mail", "Mailbox thread “Bulk chart paper order”"],
    ["booth_receipt", "Signed receipt #4"],
  ]);
  assert.equal(v.sources[0]!.rawLine, "Priya Nair · Founder · Nair Books");
  assert.match(v.sources[1]!.rawLine, /^\[2026-11-01 10:05\] Meera Kapoor: Priya Nair ka number/);
  assert.equal(v.sources[3]!.rawLine, "Agreed on 20 Nov 2026 at Mumbai Expo (follow-ups)");
  assert.deepEqual(v.sources.map((s) => s.vein.y), [18, 55, 95, 132]);
});

test("facts keep their quote and place; a mention keeps only the lines naming them, and low confidence waits (AC-R34.13)", () => {
  const v = stitchView(record(), OWNER);
  const byLabel = new Map(v.facts.map((f) => [f.label, f]));
  const price = byLabel.get("Quoted price")!;
  assert.equal(price.sourceId, "src:mail");
  assert.equal(price.pill, "Mailbox");
  assert.equal(price.quote, "Your quote of Rs 48,500 works for us.");
  assert.equal(price.trace, "Tracing the mailbox thread “Bulk chart paper order” to Priya");
  assert.equal(price.provenance, "Read by email_extract (the Simulator, no model called)");
  const phone = byLabel.get("Phone number")!;
  assert.equal(phone.pill, "WhatsApp L412");
  assert.equal(phone.trace, "Tracing the WhatsApp export, line 412, to Priya");
  assert.equal(phone.provenance, "Read by a fixed rule");
  assert.ok(!v.facts.some((f) => f.label === "Need"), "Meera's own line is not a fact about Priya");
  assert.ok(!v.facts.some((f) => f.label === "Objection"), "an unconfirmed low-confidence fact waits on the Review page");
  const promise = byLabel.get("Promise tracked")!;
  assert.deepEqual([promise.value, promise.pill, promise.pillTone], ["Overdue since 1 Dec 2026", "Overdue", "sun"]);
  assert.equal(promise.provenance, "Read by email_extract (model anthropic.example-v1)");
  const role = byLabel.get("Role")!;
  assert.deepEqual([role.cardField, role.pill, role.confidence, role.sourceId], ["title:0", "Card region", "88% sure", "src:card"]);
  const basis = byLabel.get("Lawful basis")!;
  assert.deepEqual([basis.sourceId, basis.pill, basis.value], ["src:booth_receipt", "Receipt #4", "consent, booth QR"]);
  assert.equal(v.initialFactId, v.facts[0]!.id);
  assert.ok(v.facts.length <= 8);
  // Every fact traces to a node that is drawn.
  const nodes = new Set(v.sources.map((s) => s.id));
  assert.ok(v.facts.every((f) => nodes.has(f.sourceId)));
});

test("the status sentence follows the active fact or source, and reads plainly when idle", () => {
  const v = stitchView(record(), OWNER);
  assert.equal(traceSentence(v, null), "Hover, focus or click a fact to trace it to Priya.");
  assert.equal(traceSentence(v, v.facts[0]!.id), v.facts[0]!.trace);
  assert.match(traceSentence(v, null, "src:mail"), /^Mailbox thread “Bulk chart paper order”: \d+ facts? traced to this source$/);
});

test("an open gate permits the draft and names the quote and the overdue promise (CR1-R35.2)", () => {
  const v = stitchView(record(), OWNER);
  assert.deepEqual(v.gate, { open: true, pill: "Gate open · draft permitted", synapseLabel: "Gate open", reason: null });
  assert.equal(v.recommended, "Follow up on the quote of Rs 48,500 and the promise overdue since 1 Dec 2026, quoting their own words.");
  assert.deepEqual(v.revive, { href: "/revival", disabledReason: null });
  assert.equal(v.receiptHref, "/consent", "owners see the link to the receipts, never a token");
  assert.equal(stitchView(record(), { role: "staff", demo: false }).receiptHref, null);
});

test("a withdrawn basis blocks the gate: coral, the reason in words, and the draft button disabled (CR1-R33.4)", () => {
  const rec = record({
    receipts: [receipt({ purposeWithdrawnSeq: 9, seqs: [4, 9] })],
    gate: { decisions: [{ channel: "whatsapp", allowed: false, reason: "consent was withdrawn for this purpose" }, { channel: "email", allowed: false, reason: "no consent receipt for this channel" }], minor: false },
  });
  const v = stitchView(rec, OWNER);
  assert.deepEqual(v.gate, { open: false, pill: "Gate blocked · draft blocked", synapseLabel: "Gate blocked", reason: "Consent withdrawn: drafting stopped for this person" });
  assert.deepEqual(v.basis, { label: "Consent withdrawn", tone: "coral" });
  assert.equal(v.revive.disabledReason, "Consent withdrawn: drafting stopped for this person");
  assert.match(v.recommended, /^Consent withdrawn: drafting stopped for this person\. Nothing will be drafted/);
  assert.deepEqual(v.gateTest, { action: "restore", label: "Record new consent (demo)" });
  const basis = v.facts.find((f) => f.label === "Lawful basis")!;
  assert.deepEqual([basis.value, basis.pillTone], ["Withdrawn", "sun"]);
});

test("no receipt, a minor, or a failed check each block with their own reason", () => {
  const none = gateState({ receipts: [], gate: { decisions: [{ channel: "whatsapp", allowed: false, reason: "no consent receipt for this purpose" }], minor: false } });
  assert.equal(none.reason, "No basis for follow-ups yet: ask them first");
  assert.deepEqual(basisPill({ receipts: [], gate: { decisions: [], minor: false } }), { label: "No basis yet", tone: "sun" });
  const minor = gateState({ receipts: [receipt()], gate: { decisions: [{ channel: "whatsapp", allowed: true, reason: null }], minor: true } });
  assert.equal(minor.open, false);
  assert.match(minor.reason ?? "", /minor/);
  const err = gateState({ receipts: [receipt()], gate: { decisions: [{ channel: "whatsapp", allowed: false, reason: "consent could not be checked" }], minor: false } });
  assert.equal(err.reason, "The consent check could not run, so drafting is stopped");
});

test("a minor with a guardian's live receipt may get follow-ups, never a revival (parked item H 44.2; AC-R38.4, AC-R38.5, CR1-R46.2)", () => {
  const guardian = receipt({ id: "g1", method: "guardian_link", channel: "email", eventName: null, grantedSeq: 12, seqs: [12], capturedAt: "2026-11-25T05:00:00.000Z" });
  const allowedEmail = { decisions: [{ channel: "whatsapp" as const, allowed: false, reason: "no consent receipt for this channel" }, { channel: "email" as const, allowed: true, reason: null }], minor: true };
  const rec = record({ receipts: [guardian], gate: allowedEmail });
  const g = gateState(rec);
  assert.deepEqual([g.open, g.guardian, g.reason, g.pill], [true, true, null, "Gate open · draft permitted"]);
  assert.deepEqual(basisPill(rec), { label: "Basis: consent + guardian link", tone: "leaf" });
  const v = stitchView(rec, OWNER);
  assert.equal(v.recommended, `${GUARDIAN_FOLLOW_UP}.`);
  assert.equal(v.recommended, "Follow-up allowed under the guardian's consent; no revival or marketing.");
  assert.equal(v.revive.disabledReason, MINOR_NO_REVIVAL);
  assert.ok(!JSON.stringify(v).includes("no follow-up may be drafted"));
  assert.equal(v.facts.find((f) => f.label === "Lawful basis")?.value, "consent, guardian link");

  // The student's own receipt never opens the board, even if the gate's answer were wrong; nor does a withdrawn guardian receipt.
  for (const [receipts, basis] of [
    [[receipt()], "Basis: none for a minor"],
    [[receipt({ ...guardian, purposeWithdrawnSeq: 14, seqs: [12, 14] })], "Consent withdrawn"],
  ] as const) {
    const blocked = stitchView(record({ receipts: [...receipts], gate: allowedEmail }), OWNER);
    assert.equal(blocked.gate.open, false);
    assert.equal(blocked.gate.reason, "They are marked as a minor, so no follow-up may be drafted");
    assert.equal(blocked.revive.disabledReason, "They are marked as a minor, so no follow-up may be drafted");
    assert.equal(blocked.basis.label, basis);
  }
  // With the guardian's receipt but no channel the gate allows (for example a check that could not run), it stays blocked.
  const noChannel = gateState({ receipts: [guardian], gate: { decisions: [{ channel: "email", allowed: false, reason: "consent could not be checked" }], minor: true } });
  assert.deepEqual([noChannel.open, noChannel.guardian], [false, false]);
});

test("the gate test button is offered in a demo copy only, and blocks first (CR1-R33.5)", () => {
  assert.deepEqual(stitchView(record(), OWNER).gateTest, { action: "block", label: "Test consent gate block" });
  assert.equal(stitchView(record(), { role: "owner", demo: false }).gateTest, null);
});

test("the merge audit card states the rule, shows the value to members, and offers Undo unless a later merge blocks it (CR1-R33.6)", () => {
  const v = stitchView(record(), OWNER);
  assert.equal(v.merges.length, 1);
  assert.equal(v.merges[0]!.sentence, "Matched on the email address and the normalised name.");
  assert.equal(v.merges[0]!.value, "priya.nair@nair-books.example.com");
  assert.equal(v.merges[0]!.undoBlocked, null);
  assert.equal(v.mergeNote, "Role emails and shared booth phones are never merged automatically.");
  const later = merge({ id: "01936a1e-0000-5000-8000-0000000000e2", domainId: "merge_p_y", seq: 2, mergedDomainId: "p_y", mergedName: "P. Nair", rule: "same_conversation", value: "chat-key" });
  const v2 = stitchView(record({ merges: [merge(), later] }), OWNER);
  assert.deepEqual(v2.merges.map((m) => [m.sentence, m.value, m.undoBlocked === null]), [
    ["Matched on one conversation in the import and the normalised name.", null, true],
    ["Matched on the email address and the normalised name.", "priya.nair@nair-books.example.com", false],
  ]);
  // Undone merges and merges of other people are not listed.
  assert.equal(stitchView(record({ merges: [merge({ status: "undone" }), merge({ id: "x", survivorUuid: "01936a1e-0000-7000-8000-0000000000ff" })] }), OWNER).merges.length, 0);
});

test("a confirmed card shows its saved values, checked by a member, with no Simulated tag", () => {
  const rec = record({ card: { captureId: "cap1", eventName: null, capturedAt: "2026-10-30T00:00:00.000Z", card: null, fields: { title: "Owner", phone: "+91 99999 01077" }, hasPhoto: false, simulated: true, reviewedAt: "2026-11-01T00:00:00.000Z" } });
  const role = stitchView(rec, OWNER).facts.find((f) => f.label === "Role")!;
  assert.deepEqual([role.value, role.confidence, role.simulated, role.status], ["Owner", "Checked by a member", false, "Confirmed by a member"]);
});

test("a person with no source says so, and draws no vein", () => {
  const v = stitchView(record({ items: [], facts: [], card: null, receipts: [], merges: [] }), OWNER);
  assert.equal(v.sources.length, 0);
  assert.equal(v.facts.length, 0);
  assert.match(v.emptySources ?? "", /No sources are linked/);
  assert.equal(v.initialFactId, null);
  assert.equal(v.idleTrace, "No confirmed facts to trace yet.");
});

test("the Audit lens lists the basis, a live ledger check, the key, retention, grounding, provenance and audit rows (CR1-R35.3)", () => {
  const rec = record({ receipts: [receipt({ seqs: [4, 7] }), receipt({ id: "r2", method: "import_existing_conversation", basis: "voluntary_provision", channel: "email", grantedSeq: 6, seqs: [6] })] });
  const v = stitchView(rec, OWNER);
  const audit: AuditRecord = {
    verify: { ok: true },
    rows: [{ at: "2026-12-01T10:00:00.000Z", actor: "01936a1e-0000-7000-8000-00000000aaaa", action: "person.unstitch", entity: "merge" }, { at: "2026-11-30T10:00:00.000Z", actor: "person:x", action: "person.withdraw", entity: "person" }],
    lastDraftAt: "2026-11-28T10:00:00.000Z",
  };
  const a = auditLensView(rec, audit, v);
  const row = (term: string) => a.rows.find((r) => r.term === term)!;
  assert.match(row("Lawful basis").detail, /Methods: consent: self_qr; voluntary_provision: import_existing_conversation/);
  assert.equal(row("Ledger").detail, "seq 4 to 7 (SHA-256 intact, checked just now)");
  assert.equal(row("Signing key").detail, "demo-01234567…");
  assert.match(row("Retention").detail, /People, facts and interactions: While the basis is valid, plus 365 days/);
  assert.match(row("Retention").detail, /Unconfirmed card photos: 7 days after capture/);
  assert.match(row("Grounding check").detail, /^Every number in a draft must appear in a source\. The last draft for this person, on 28 Nov 2026, passed it/);
  assert.ok(a.rows.every((r) => /\b(AC-R|CR1-R)\d/.test(r.refs)), "every claim names its requirement ids");
  assert.ok(a.facts.some((f) => f.provenance === "Read by a fixed rule"));
  assert.deepEqual(a.audit.map((x) => [x.action, x.actor]), [["Unstitched a merge", "A member"], ["Withdrawal recorded", "The person"]]);
  // A break after the person's last event leaves their events intact; one inside their range does not.
  assert.match(auditLensView(rec, { ...audit, verify: { ok: false, firstBreakSeq: 12 } }, v).rows[1]?.detail, /SHA-256 intact/);
  assert.equal(auditLensView(rec, { ...audit, verify: { ok: false, firstBreakSeq: 5 } }, v).rows[1]?.detail, "seq 4 to 7: broken at seq 5, checked just now");
  assert.match(auditLensView(rec, { ...audit, verify: null }, v).rows[1]?.detail, /could not run/);
  assert.equal(auditLensView(rec, { verify: null, rows: [], lastDraftAt: null }, v).auditEmpty, "No audit rows name this person yet.");
});

test("small helpers: lens parsing and links, key ids, subjects and provenance", () => {
  assert.equal(parseLens("audit"), "audit");
  assert.equal(parseLens("sales"), "sales");
  assert.equal(parseLens("<script>"), "sales");
  assert.equal(parseLens(undefined), "sales");
  assert.deepEqual(lensLinks(P, "audit").map((l) => [l.label, l.href, l.current]), [
    ["Sales action lens", `/people/${P}?lens=sales#stitch`, false],
    ["DPDP audit lens", `/people/${P}?lens=audit#stitch`, true],
  ]);
  assert.equal(shortKeyId("k1"), "k1");
  assert.equal(mailSubject(mailText), "Bulk chart paper order");
  assert.equal(mailSubject("no headers"), null);
  assert.equal(provenanceText("chat_extract", null, false), "Read by chat_extract (model not recorded)");
});

test("line refs: encode runs, decode them back, and find a quote's export line", () => {
  assert.equal(encodeLineRef([12, 13, 14, 15, 18, 20, 21]), "lines:12-15,18,20-21");
  assert.equal(encodeLineRef([]), null);
  assert.deepEqual(decodeLineRef("lines:12-15,18,20-21"), [12, 13, 14, 15, 18, 20, 21]);
  for (const bad of ["lines:", "lines:5-3", "lines:a", "12-15", null, "lines:1-99999"]) assert.equal(decodeLineRef(bad), null, String(bad));
  assert.equal(lineOfQuote("a\nb two\nc", "lines:7,8,10", "two"), 8);
  assert.equal(lineOfQuote("a\nb", "lines:7", "b"), null, "a ref that does not fit the text gives no line");
  assert.equal(lineOfQuote("a\nb", "lines:7-8", "zzz"), null);
});

test("chat windows keep each text line's export line, continuation lines included", () => {
  const text = ["12/03/2024, 10:00 - Asha: hello", "12/03/2024, 10:01 - Ravi: first line", "second line", "12/03/2024, 10:02 - Asha: Rs 500 for 2 pens"].join("\n");
  const [w] = chatWindows(parse(text), "Ravi");
  assert.ok(w);
  assert.equal(w.rawRef, "lines:1-4");
  assert.equal(lineOfQuote(w.text, w.rawRef, "Rs 500 for 2 pens"), 4);
  assert.equal(lineOfQuote(w.text, w.rawRef, "second line"), 3);
});

// CR-01 task 50.2 (original task 47, AC-R3.6): a card whose details came from a badge QR is labelled "Badge QR", never Simulated.
test("a badge QR card is labelled Badge QR, read from the code with no model, and not Simulated", () => {
  const badgeCard = { ...CARD, name: { ...CARD.name!, confidence: 1, regionId: "qr:name" } };
  const v = stitchView(record({ card: { captureId: "cap1", source: "badge_qr", eventName: "Pune Book Fair", capturedAt: "2026-10-30T00:00:00.000Z", card: badgeCard, fields: { name: "Priya Nair" }, hasPhoto: false, simulated: false, reviewedAt: null } }), OWNER);
  const node = v.sources.find((s) => s.kind === "card");
  assert.deepEqual([node?.kindLabel, node?.label], ["Badge QR", "Badge QR read at Pune Book Fair"]);
  const name = v.facts.find((f) => f.id === "card:title:0");
  assert.deepEqual([name?.pill, name?.where, name?.confidence, name?.provenance, name?.simulated], ["Badge QR", "Badge QR read at Pune Book Fair", "From the badge QR", "Read from the badge QR code (no model called)", false]);
  // A photographed card keeps its own labels.
  const photo = stitchView(record(), OWNER);
  assert.equal(photo.sources.find((s) => s.kind === "card")?.kindLabel, "Card read");
});
