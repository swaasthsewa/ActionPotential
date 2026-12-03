// CR-02 W2-F4 (CR2-R23.2, CR2-R23.3, CR2-P6): the booth form opened from the rep's handshake code. A valid token links the
// form to the capture: the submit records the visitor's own basis on the person the port's claim returns (the capture's
// person), with the capture in the receipt's evidence, issues the receipt and composes the visitor_qr drafts. A used, expired,
// unknown, malformed or wrong-event token, a lost race, or a failing lookup gives the plain booth form, and the page says
// nothing about why or about anyone. In-memory fakes; the Postgres side is handshake-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { HANDSHAKE_LINE, submitVisitor, visitorFormView, type EventContext, type TokenKind, type VisitorDeps } from "../../src/views/public-consent.ts";
import { createComposer } from "../../src/modules/drafts/compose.ts";
import {
  HANDSHAKE_TOKEN,
  HandshakeRefused,
  handshakePath,
  handshakeTokenOf,
  issueHandshakeToken,
  newHandshakeToken,
  type HandshakeLink,
  type HandshakePort,
  type HandshakeVisitor,
} from "../../src/modules/consent/handshake.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { issueChallenge, leadingZeroBits, POW_BITS } from "../../src/platform/security/pow.ts";
import { STANDARD_NOTICE, type EventRow } from "../../src/views/events.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { buildDrafts } from "./drafts-fakes.ts";
import { CTX, WS, WS2 } from "./consent-fakes.ts";

const POW_KEY = "test-pow-key-for-unit-tests";
const EVENT_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_EVENT = "55555555-5555-4555-8555-000000000002";
const EVENT_TOKEN = "event-token-0123456789abc";
const NOW = Date.parse("2026-12-02T08:00:00.000Z");
const CAPTURE = "99999999-9999-4999-8999-000000000001";
const CAPTURE_PERSON = "66666666-6666-4666-8666-0000000000c1";
const FORM_PERSON = "66666666-6666-4666-8666-0000000000f1";
const PHONE = "+919999901041";
const EMAIL = "visitor@example.com";
const NO_OWN = { phones: [], emails: [], gstins: [], skus: [] };

const event: EventRow = {
  id: EVENT_ID, name: "Trade Fair", kind: "trade_show", venue: "Hall A", startsOn: "2026-12-02", endsOn: "2026-12-03",
  noticeText: STANDARD_NOTICE, noticeVersion: "n1-abc", createdAt: "2026-12-01T00:00:00.000Z",
};

function solve(challenge: string): string {
  for (let i = 0; ; i++) {
    if (leadingZeroBits(createHash("sha256").update(`${challenge}:${i}`).digest()) >= POW_BITS) return String(i);
  }
}

/** A fake port: `valid` maps a token hash to its workspace, event and capture; `claim` follows `claimResult`. */
function setup(o: { tokenWorkspace?: string; tokenEvent?: string; claimResult?: "person" | "lost"; resolveThrows?: boolean; port?: boolean } = {}) {
  const b = buildDrafts({
    at: "2026-12-02T08:35:00.000Z",
    people: [
      { id: CAPTURE_PERSON, status: "active", phoneE164: PHONE, email: EMAIL },
      { id: FORM_PERSON, status: "active", phoneE164: PHONE, email: EMAIL },
    ],
  });
  const tokens = new Map<string, { workspaceId: string; targetId: string }>();
  const key = (k: TokenKind, h: Buffer) => `${k}:${h.toString("hex")}`;
  tokens.set(key("visitor_form", hashToken(EVENT_TOKEN)), { workspaceId: WS, targetId: EVENT_ID });
  const ec: EventContext = { event, business: { name: "Asha Traders", grievanceContact: "help@asha.example.com", signingKeyId: "k1", ctx: CTX } };
  const hs = newHandshakeToken();
  const used = new Set<string>();
  const calls: string[] = [];
  const claims: { link: HandshakeLink; visitor: HandshakeVisitor; inTx: boolean }[] = [];
  let inTx = false;
  const port: HandshakePort = {
    resolve: async (ws, eventId, hash) => {
      calls.push("resolve");
      if (o.resolveThrows) throw new Error("db down");
      const tokenWs = o.tokenWorkspace ?? WS;
      const tokenEvent = o.tokenEvent ?? EVENT_ID;
      if (!hash.equals(hs.hash) || used.has(hash.toString("hex")) || tokenWs !== ws || tokenEvent !== eventId) return null;
      return { captureId: CAPTURE, tokenHash: hash };
    },
    claim: async (_ws, link, visitor) => {
      calls.push("claim");
      claims.push({ link, visitor, inTx });
      if (o.claimResult === "lost") return null;
      used.add(link.tokenHash.toString("hex"));
      return CAPTURE_PERSON;
    },
  };
  const tx = { run: async <T>(ws: string, fn: () => Promise<T>) => b.tx.run(ws, async () => { inTx = true; try { return await fn(); } finally { inTx = false; } }) };
  const ensured: string[] = [];
  const core = createComposer({ drafts: b.drafts, gate: b.gate, people: b.people, ownIdentifiers: async () => NO_OWN, saidNo: async () => false });
  const visitor: VisitorDeps = {
    resolver: { resolve: async (k: TokenKind, h: Buffer) => tokens.get(key(k, h)) ?? null },
    loadEvent: async (ws, id) => (ws === WS && id === EVENT_ID ? ec : null),
    people: { ensure: async (_ws, p) => (ensured.push(p.name), FORM_PERSON) },
    recorderFor: () => b.recorder,
    issueReceiptToken: async (ws, receiptId, hash) => void tokens.set(key("receipt", hash), { workspaceId: ws, targetId: receiptId }),
    compose: { draft: core, existing: (ws, personId) => b.draftStore.forPerson(ws, personId) },
    ...(o.port === false ? {} : { handshake: port }),
    tx,
    powSecret: POW_KEY,
    nowMs: () => NOW,
  };
  return { b, visitor, token: hs.token, calls, claims, ensured, used };
}

const filled = (over: Record<string, unknown> = {}) => {
  const challenge = issueChallenge(POW_KEY, NOW);
  return { name: "Asha Rao", email: EMAIL, phone: "99999 01041", organisation: "", website: "", powChallenge: challenge, powNonce: solve(challenge), ticked: ["follow_up"], ...over };
};

test("a handshake token is 32 random bytes in base64url, its path carries the event token and the capture token", () => {
  const t = newHandshakeToken();
  assert.match(t.token, HANDSHAKE_TOKEN);
  assert.equal(Buffer.from(t.token, "base64url").length, 32);
  assert.ok(t.hash.equals(hashToken(t.token)));
  assert.notEqual(newHandshakeToken().token, t.token);
  assert.equal(handshakePath(EVENT_TOKEN, t.token), `/c/e/${EVENT_TOKEN}?capture=${t.token}`);
  assert.equal(handshakeTokenOf(t.token), t.token);
  for (const bad of [undefined, "", "short", `${t.token}x`, `${t.token.slice(0, 42)}!`, ["x"]]) assert.equal(handshakeTokenOf(bad), null, String(bad));
});

test("a valid token links the form, and the page names no one (CR2-R23.3)", async () => {
  const s = setup();
  const view = await visitorFormView(s.visitor, EVENT_TOKEN, { capture: s.token });
  assert.deepEqual([view.state, view.capture, view.handshakeLine], ["ready", s.token, HANDSHAKE_LINE]);
  assert.ok(!/Asha Rao|visitor@|\+91|9999901041/.test(JSON.stringify(view)), "nothing about the capture's person");
  const plain = await visitorFormView(s.visitor, EVENT_TOKEN);
  // The challenge is random per view; everything else is the plain booth form.
  assert.deepEqual({ ...view, capture: null, handshakeLine: null, challenge: "" }, { ...plain, challenge: "" }, "otherwise the same form as the plain booth form");
});

test("a used, unknown, malformed, wrong-event or wrong-workspace token, a failing lookup or no port gives the plain form with nothing said (CR2-R23.2)", async () => {
  const plainOf = async (s: ReturnType<typeof setup>, capture: string) => {
    const v = await visitorFormView(s.visitor, EVENT_TOKEN, { capture });
    return [v.state, v.capture, v.handshakeLine, v.message];
  };
  const fresh = setup();
  const plain = ["ready", null, null, (await visitorFormView(fresh.visitor, EVENT_TOKEN)).message];
  assert.deepEqual(await plainOf(fresh, newHandshakeToken().token), plain, "unknown");
  assert.deepEqual(await plainOf(fresh, "not-a-token"), plain, "malformed");
  assert.deepEqual(fresh.calls, ["resolve"], "a malformed token is never looked up");
  assert.deepEqual(await plainOf(setup({ tokenEvent: OTHER_EVENT }), fresh.token), plain);
  const wrongEvent = setup({ tokenEvent: OTHER_EVENT });
  assert.deepEqual(await plainOf(wrongEvent, wrongEvent.token), plain, "another event's capture");
  const wrongWs = setup({ tokenWorkspace: WS2 });
  assert.deepEqual(await plainOf(wrongWs, wrongWs.token), plain, "another workspace's capture");
  const down = setup({ resolveThrows: true });
  assert.deepEqual(await plainOf(down, down.token), plain, "a failing lookup");
  const none = setup({ port: false });
  assert.deepEqual(await plainOf(none, none.token), plain, "no port");
  // Used: after one submit the same token gives the plain form.
  const s = setup();
  await submitVisitor(s.visitor, EVENT_TOKEN, filled({ capture: s.token }));
  assert.deepEqual(await plainOf(s, s.token), plain, "used");
});

test("submitting with a valid token records the visitor's own basis on the capture's person, once, and composes the drafts (CR2-R23.2)", async () => {
  const s = setup();
  const r = await submitVisitor(s.visitor, EVENT_TOKEN, filled({ capture: s.token, ticked: ["follow_up", "event_updates"] }));
  assert.ok(r.ok && r.kind === "receipt", JSON.stringify(r));
  if (!r.ok || r.kind !== "receipt") return;
  assert.deepEqual(s.calls, ["resolve", "claim"]);
  assert.equal(s.claims[0]?.inTx, true, "the token is marked used inside the submit's transaction");
  assert.deepEqual(s.claims[0]?.visitor, { name: "Asha Rao", organisation: null, phone: PHONE, email: EMAIL });
  assert.deepEqual(s.ensured, [], "the capture's person, not a new one");
  const receipts = await s.b.store.allReceipts(WS);
  assert.ok(receipts.length >= 2);
  for (const x of receipts) {
    assert.deepEqual([x.personId, x.method, x.basis], [CAPTURE_PERSON, "self_qr", "consent"]);
    assert.match(x.evidenceRef ?? "", new RegExp(`^event:${EVENT_ID};form:[0-9a-f-]{36};capture:${CAPTURE}$`));
  }
  assert.ok(r.drafts.some((d) => d.purpose === "follow_up" && d.outcome === "made"));
  assert.ok([...s.b.draftRows.values()].every((d) => d.personId === CAPTURE_PERSON && d.origin === "visitor_qr" && d.status === "waiting"));
  assert.equal(s.b.verifier.verify(await s.b.exporter.export(CTX)).ok, true, "the ledger still verifies (CR2-P6)");
});

test("a claim that loses the race, or a refused submit, falls back without linking; a refused submit claims nothing", async () => {
  const s = setup({ claimResult: "lost" });
  const r = await submitVisitor(s.visitor, EVENT_TOKEN, filled({ capture: s.token }));
  assert.ok(r.ok);
  assert.deepEqual(s.ensured, ["Asha Rao"], "the plain form's person");
  for (const x of await s.b.store.allReceipts(WS)) {
    assert.equal(x.personId, FORM_PERSON);
    assert.doesNotMatch(x.evidenceRef ?? "", /capture:/);
  }
  const refused = setup();
  const bad = await submitVisitor(refused.visitor, EVENT_TOKEN, filled({ capture: refused.token, ticked: [] }));
  assert.deepEqual(bad.ok ? null : bad.code, "tick");
  assert.deepEqual(refused.calls, [], "nothing is looked up or claimed for a refused form");
  assert.equal(refused.used.size, 0);
});

test("issueHandshakeToken: only for a not-asked adult capture of the workspace, and the expiry comes from Postgres", async () => {
  const rows: Record<string, Record<string, unknown>> = {
    [CAPTURE]: { agreement: "not_asked", adult: null },
    "99999999-9999-4999-8999-000000000002": { agreement: "card_given", adult: true },
    "99999999-9999-4999-8999-000000000003": { agreement: "not_asked", adult: false },
  };
  const inserted: unknown[][] = [];
  const tx: TxClient = {
    query: async (sql, params = []) => {
      if (sql.startsWith("SELECT")) return { rows: rows[String(params[1])] ? [rows[String(params[1])]] : [] };
      inserted.push(params);
      return { rows: [{ expires_at: new Date(NOW + 30 * 60_000) }] };
    },
  };
  const t = await issueHandshakeToken(tx, WS, CAPTURE);
  assert.match(t.token, HANDSHAKE_TOKEN);
  assert.equal(t.expiresAt.getTime(), NOW + 30 * 60_000);
  assert.deepEqual(inserted.map((p) => [p[0], p[1], (p[2] as Buffer).equals(hashToken(t.token))]), [[WS, CAPTURE, true]], "only the hash is stored");
  for (const [id, code] of [
    ["99999999-9999-4999-8999-000000000002", "asked"],
    ["99999999-9999-4999-8999-000000000003", "minor"],
    ["99999999-9999-4999-8999-000000000009", "not_found"],
    ["not-a-uuid", "not_found"],
  ] as const) {
    await assert.rejects(issueHandshakeToken(tx, WS, id), (e: unknown) => e instanceof HandshakeRefused && e.code === code, id);
  }
  assert.equal(inserted.length, 1);
});
