// CR2-R13.1 (W1-F1): a Visitor_Form submit makes, through composeDraft's core, at most one waiting draft per ticked Purpose,
// follow_up first, with origin visitor_qr. Unticked purposes get none, a repeat submit adds none, a minor gets none, and a
// refused or failing draft never fails the submit. Nothing is sent: the composer has no send path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  draftOrder,
  submitVisitor,
  VISITOR_DRAFTS,
  type EventContext,
  type TokenKind,
  type VisitorCompose,
  type VisitorDeps,
} from "../../src/views/public-consent.ts";
import { createComposer, type ComposeFn } from "../../src/modules/drafts/compose.ts";
import { checkNumbers, editableText, type DraftStore, type PersonContact } from "../../src/modules/drafts/index.ts";
import { composeDraft } from "../../src/modules/drafts/contracts.ts";
import type { ConsentPurpose } from "../../src/modules/consent/types.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { issueChallenge, leadingZeroBits, POW_BITS } from "../../src/platform/security/pow.ts";
import { COLLEGE_FAIR_TEMPLATE, STANDARD_NOTICE, type EventRow } from "../../src/views/events.ts";
import { buildDrafts } from "./drafts-fakes.ts";
import { CTX, WS } from "./consent-fakes.ts";

const POW_KEY = "test-pow-key-for-unit-tests";
const EVENT_ID = "55555555-5555-4555-8555-555555555555";
const EVENT_TOKEN = "event-token-0123456789abc";
const NOW = Date.parse("2026-12-02T08:00:00.000Z");
const VISITOR = "66666666-6666-4666-8666-000000000001";
const PHONE = "+919999901031";
const EMAIL = "asha@example.com";
const NO_OWN = { phones: [], emails: [], gstins: [], skus: [] };

const event = (kind: EventRow["kind"]): EventRow => ({
  id: EVENT_ID, name: "Trade Fair", kind, venue: "Hall A", startsOn: "2026-12-02", endsOn: "2026-12-03",
  noticeText: kind === "college_fair" ? `${STANDARD_NOTICE} ${COLLEGE_FAIR_TEMPLATE.noticeAddition}` : STANDARD_NOTICE,
  noticeVersion: "n1-abc", createdAt: "2026-12-01T00:00:00.000Z",
});

function solve(challenge: string): string {
  for (let i = 0; ; i++) {
    if (leadingZeroBits(createHash("sha256").update(`${challenge}:${i}`).digest()) >= POW_BITS) return String(i);
  }
}

interface Opts {
  kind?: EventRow["kind"];
  person?: Partial<PersonContact>;
  /** Wraps the composer, to make it throw or to count its calls. */
  wrap?: (c: ComposeFn) => ComposeFn;
  existing?: VisitorCompose["existing"];
}

function setup(o: Opts = {}) {
  const b = buildDrafts({ at: "2026-12-02T08:35:00.000Z", people: [{ id: VISITOR, status: "active", phoneE164: PHONE, email: EMAIL, ...o.person }] });
  const tokens = new Map<string, { workspaceId: string; targetId: string }>();
  const key = (k: TokenKind, h: Buffer) => `${k}:${h.toString("hex")}`;
  tokens.set(key("visitor_form", hashToken(EVENT_TOKEN)), { workspaceId: WS, targetId: EVENT_ID });
  const ec: EventContext = { event: event(o.kind ?? "trade_show"), business: { name: "Asha Traders", grievanceContact: "help@asha.example.com", signingKeyId: "k1", ctx: CTX } };
  const core = createComposer({ drafts: b.drafts, gate: b.gate, people: b.people, ownIdentifiers: async () => NO_OWN, saidNo: async () => false });
  const calls: { purpose: ConsentPurpose; channel: string; origin: string }[] = [];
  const counted: ComposeFn = async (input, ctx) => {
    calls.push({ purpose: input.purpose, channel: input.channel, origin: input.origin });
    return core(input, ctx);
  };
  const failures: unknown[] = [];
  const compose: VisitorCompose = {
    draft: o.wrap ? o.wrap(counted) : counted,
    existing: o.existing ?? ((ws, personId) => b.draftStore.forPerson(ws, personId)),
    failed: (e) => void failures.push(e),
  };
  const minors: string[] = [];
  const visitor: VisitorDeps = {
    resolver: { resolve: async (k: TokenKind, h: Buffer) => tokens.get(key(k, h)) ?? null },
    loadEvent: async (ws, id) => (ws === WS && id === EVENT_ID ? ec : null),
    people: { ensure: async () => VISITOR },
    recorderFor: () => b.recorder,
    issueReceiptToken: async (ws, receiptId, hash) => void tokens.set(key("receipt", hash), { workspaceId: ws, targetId: receiptId }),
    guardian: {
      createMinor: async (_ws, input) => {
        minors.push(input.name);
        return { personId: "77777777-7777-4777-8777-777777777777", token: "g".repeat(22), request: {} as never };
      },
    },
    compose,
    tx: b.tx,
    powSecret: POW_KEY,
    nowMs: () => NOW,
  };
  const drafts = () => [...b.draftRows.values()];
  return { b, visitor, calls, failures, drafts, minors };
}

const filled = (over: Record<string, unknown> = {}) => {
  const challenge = issueChallenge(POW_KEY, NOW);
  return { name: "Asha Rao", email: EMAIL, phone: "99999 01031", organisation: "", website: "", powChallenge: challenge, powNonce: solve(challenge), ...over };
};

async function submit(s: ReturnType<typeof setup>, over: Record<string, unknown>) {
  const r = await submitVisitor(s.visitor, EVENT_TOKEN, filled(over));
  assert.ok(r.ok && r.kind === "receipt", JSON.stringify(r));
  if (!r.ok || r.kind !== "receipt") throw new Error("the submit was refused");
  return r;
}

test("each ticked purpose yields one waiting visitor_qr draft, follow_up first, and nothing is sent (CR2-R13.1)", async () => {
  const s = setup();
  const r = await submit(s, { ticked: ["marketing_email", "event_updates", "follow_up"] });
  assert.deepEqual(r.drafts.map((d) => [d.purpose, d.outcome, d.channel]), [
    ["follow_up", "made", "whatsapp"],
    ["marketing_email", "made", "email"],
    ["event_updates", "made", "whatsapp"],
  ]);
  const rows = s.drafts();
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((d) => d.purpose), ["follow_up", "marketing_email", "event_updates"], "follow_up is composed first");
  for (const d of rows) {
    assert.equal(d.status, "waiting");
    assert.equal(d.origin, "visitor_qr");
    assert.equal(d.personId, VISITOR);
    assert.equal(d.handedOverAt, null, "nothing is handed over, let alone sent");
    assert.ok(d.body.startsWith(VISITOR_DRAFTS[d.purpose].body));
    assert.match(d.body, /To stop further messages, open your receipt and withdraw: /);
  }
  assert.equal(rows.find((d) => d.purpose === "marketing_email")?.subject, VISITOR_DRAFTS.marketing_email.subject);
  assert.equal(rows.find((d) => d.purpose === "follow_up")?.subject, null, "a WhatsApp draft has no subject");
  assert.deepEqual(s.b.sent, []);
  assert.deepEqual(s.failures, []);
});

test("unticked purposes get no draft", async () => {
  const s = setup();
  const r = await submit(s, { ticked: ["event_updates"] });
  assert.deepEqual(r.drafts.map((d) => d.purpose), ["event_updates"]);
  assert.deepEqual(s.drafts().map((d) => d.purpose), ["event_updates"]);
  assert.deepEqual([...new Set(s.calls.map((c) => c.purpose))], ["event_updates"]);
});

test("a repeat submit keeps the waiting draft and adds none for the same purpose, and adds one for a newly ticked purpose", async () => {
  const s = setup();
  await submit(s, { ticked: ["follow_up"] });
  const again = await submit(s, { ticked: ["follow_up", "marketing_whatsapp"] });
  assert.deepEqual(again.drafts.map((d) => [d.purpose, d.outcome]), [["follow_up", "kept"], ["marketing_whatsapp", "made"]]);
  const rows = s.drafts();
  assert.equal(rows.filter((d) => d.purpose === "follow_up").length, 1);
  assert.equal(rows.filter((d) => d.purpose === "marketing_whatsapp").length, 1);
});

test("once the visitor draft is handed over or skipped, a later submit may make a new one", async () => {
  const s = setup();
  await submit(s, { ticked: ["follow_up"] });
  const first = s.drafts()[0];
  s.b.draftRows.set(first.id, { ...first, status: "skipped" });
  const again = await submit(s, { ticked: ["follow_up"] });
  assert.equal(again.drafts[0]?.outcome, "made");
  assert.equal(s.drafts().filter((d) => d.status === "waiting").length, 1);
});

test("a waiting draft of another origin does not stop the visitor draft", async () => {
  const s = setup({ existing: async () => [{ purpose: "follow_up", status: "waiting", origin: "manual" }] });
  const r = await submit(s, { ticked: ["follow_up"] });
  assert.equal(r.drafts[0]?.outcome, "made");
});

test("when the person's drafts cannot be read, no draft is made and the submit still succeeds", async () => {
  const s = setup({
    existing: async () => {
      throw new Error("drafts read failed");
    },
  });
  const r = await submit(s, { ticked: ["follow_up"] });
  assert.deepEqual(r.drafts, [{ purpose: "follow_up", outcome: "failed", channel: null }]);
  assert.equal(s.calls.length, 0);
  assert.equal(s.failures.length, 1);
  assert.equal(r.receiptCount, 2);
});

test("a blocked compose (no channel on file) does not fail the submit, and the next channel is tried", async () => {
  // The directory has no WhatsApp number for them: WhatsApp is refused, email is made.
  const s1 = setup({ person: { phoneE164: null } });
  const r1 = await submit(s1, { ticked: ["follow_up"] });
  assert.deepEqual(r1.drafts.map((d) => [d.outcome, d.channel]), [["made", "email"]]);
  assert.deepEqual(s1.calls.map((c) => c.channel), ["whatsapp", "email"]);

  // No contact at all on file: every channel is refused, the receipts stand and no draft exists.
  const s2 = setup({ person: { phoneE164: null, email: null } });
  const r2 = await submit(s2, { ticked: ["follow_up", "marketing_email"] });
  assert.deepEqual(r2.drafts.map((d) => [d.purpose, d.outcome, d.reason]), [
    ["follow_up", "blocked", "no_channel"],
    ["marketing_email", "blocked", "no_channel"],
  ]);
  assert.equal(r2.receiptCount, 3);
  assert.equal((await s2.b.store.allReceipts(WS)).length, 3);
  assert.equal(s2.drafts().length, 0);
});

test("a composer that throws does not fail the submit and the other purposes still get their drafts", async () => {
  const s = setup({
    wrap: (c) => async (input, ctx) => {
      if (input.purpose === "follow_up") throw new Error("compose failed");
      return c(input, ctx);
    },
  });
  const r = await submit(s, { ticked: ["follow_up", "event_updates"], phone: "" });
  assert.deepEqual(r.drafts.map((d) => [d.purpose, d.outcome]), [["follow_up", "failed"], ["event_updates", "made"]]);
  assert.equal(s.failures.length, 1);
  assert.equal((await s.b.store.allReceipts(WS)).length, 2, "the receipts are kept");
});

test("a minor gets no draft: the under-18 path composes nothing, and a person marked as under 18 is refused by the gate", async () => {
  const fair = setup({ kind: "college_fair" });
  const r = await submitVisitor(fair.visitor, EVENT_TOKEN, filled({ phone: "", email: "", age: "minor", guardianContact: "kavita.patel@patel-family.example.com" }));
  assert.ok(r.ok && r.kind === "guardian");
  assert.deepEqual(fair.minors, ["Asha Rao"]);
  assert.equal(fair.calls.length, 0);
  assert.equal(fair.drafts().length, 0);

  const flagged = setup();
  flagged.b.minors.add(VISITOR);
  const r2 = await submit(flagged, { ticked: ["follow_up", "event_updates"] });
  assert.deepEqual(r2.drafts.map((d) => [d.purpose, d.outcome, d.reason]), [
    ["follow_up", "blocked", "minor"],
    ["event_updates", "blocked", "minor"],
  ]);
  assert.equal(flagged.drafts().length, 0);
});

test("without the compose dependency a submit makes no draft (the demo's booth makes its own)", async () => {
  const s = setup();
  const { compose: _unused, ...rest } = s.visitor;
  void _unused;
  const r = await submitVisitor(rest, EVENT_TOKEN, filled({ ticked: ["follow_up"] }));
  assert.ok(r.ok && r.kind === "receipt");
  if (r.ok && r.kind === "receipt") assert.deepEqual(r.drafts, []);
  assert.equal(s.drafts().length, 0);
});

test("the fixed texts hold no number, so the number check passes with no sources, and follow_up is ordered first", () => {
  for (const [purpose, t] of Object.entries(VISITOR_DRAFTS)) {
    assert.ok(checkNumbers(`${t.subject}\n${t.body}`, []).ok, purpose);
    assert.doesNotMatch(`${t.subject} ${t.body}`, /!/);
    assert.equal(editableText(t.body), t.body);
  }
  assert.deepEqual(draftOrder([{ purpose: "event_updates" }, { purpose: "follow_up" }, { purpose: "event_updates" }]), ["follow_up", "event_updates"]);
});

test("the Web wiring fits: composeDraft is the draft port and DraftStore.forPerson the existing-drafts read", () => {
  // A compile-time check for the wiring requested in src/web-data.ts (typecheck covers this file).
  const forPerson: DraftStore["forPerson"] = async () => [];
  const wired: VisitorCompose = { draft: composeDraft, existing: forPerson };
  assert.equal(typeof wired.draft, "function");
});
