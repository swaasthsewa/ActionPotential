// CR-02 W2-E7 (CR2-R23.1, CR2-R23.3; design "Handshake QR"): the vCard writer (src/modules/cards/vcard.ts: RFC 6350 text
// escaping and 75-octet folding, CRLF, vCard 3.0 for the phones' contact apps) and the booth form's "Save our contact" card
// (src/views/expo-contact-card.ts: the business's name and its own phones and emails only, served on the public /c/e path).
// The output is read back with the badge QR reader (src/modules/cards/badge-qr.ts parseVCard).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildVCard, escapeText, FOLD_OCTETS, foldLine, MAX_VCARD_VALUE, vcardFileName } from "../../src/modules/cards/vcard.ts";
import { parseVCard } from "../../src/modules/cards/badge-qr.ts";
import { boothContactCard, CONTACT_CARD_MAX, contactCardPath, contactCardResponse, loadContactCard, type ContactCardDeps } from "../../src/views/expo-contact-card.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import type { EventContext } from "../../src/views/public-consent.ts";

const octets = (s: string): number => new TextEncoder().encode(s).length;
/** RFC 6350 section 3.2: a CRLF followed by one space or tab is removed. */
const unfold = (s: string): string => s.replace(/\r\n[ \t]/g, "");

test("escapeText follows RFC 6350 section 3.4: backslash, comma, semicolon and line break", () => {
  assert.equal(escapeText("a\\b"), "a\\\\b");
  assert.equal(escapeText("Sharma, Gupta; and Co"), "Sharma\\, Gupta\\; and Co");
  assert.equal(escapeText("one\ntwo"), "one\\ntwo");
  assert.equal(escapeText("plain"), "plain");
});

test("foldLine keeps every line within 75 octets, never splits a UTF-8 character or an escape, and unfolds to the original", () => {
  const cases = [
    "NOTE:" + "x".repeat(200),
    "FN:" + "दिल्ली स्टेशनरी ".repeat(12),
    "NOTE:" + "a\\,".repeat(60),
    "ORG:" + "😀".repeat(40),
    "FN:short",
  ];
  for (const line of cases) {
    const folded = foldLine(line);
    const parts = folded.split("\r\n");
    for (const [i, p] of parts.entries()) {
      assert.ok(octets(p) <= FOLD_OCTETS, `line ${i} has ${octets(p)} octets`);
      if (i > 0) assert.ok(p.startsWith(" ") && p.length > 1, "a continuation starts with one space");
      assert.ok(!p.includes("\uFFFD"), "no broken character");
      // A line never ends between a backslash and the character it escapes.
      assert.ok(!/(^|[^\\])(\\\\)*\\$/.test(p), `line ${i} ends inside an escape`);
    }
    assert.equal(unfold(folded), line);
  }
  assert.equal(foldLine("FN:short"), "FN:short");
});

test("buildVCard writes a vCard 3.0 with CRLF endings that reads back with the same values", () => {
  const card = buildVCard({
    formattedName: "Sharma, Paper; Co",
    organisation: "Sharma, Paper; Co",
    phones: ["+919999901001", "+919999901002"],
    emails: ["sales@example.com"],
    note: "You met us at Delhi Stationery Expo.\nStall 12",
    company: true,
  });
  assert.ok(card.startsWith("BEGIN:VCARD\r\nVERSION:3.0\r\n"));
  assert.ok(card.endsWith("END:VCARD\r\n"));
  assert.ok(!/(^|[^\r])\n/.test(card), "every line break is CRLF");
  const lines = unfold(card).split("\r\n");
  assert.ok(lines.includes("N:;;;;"), "N, which 3.0 requires");
  assert.ok(lines.includes("FN:Sharma\\, Paper\\; Co"));
  assert.ok(lines.includes("TEL;TYPE=WORK,VOICE:+919999901001"));
  assert.ok(lines.includes("EMAIL;TYPE=INTERNET,WORK:sales@example.com"));
  assert.ok(lines.includes("NOTE:You met us at Delhi Stationery Expo.\\nStall 12"));
  assert.ok(lines.includes("X-ABShowAs:COMPANY"));
  const back = parseVCard(card);
  assert.ok(back);
  assert.equal(back.name, "Sharma, Paper; Co");
  assert.equal(back.organisation, "Sharma, Paper; Co");
  assert.deepEqual(back.phones, ["+919999901001", "+919999901002"]);
  assert.deepEqual(back.emails, ["sales@example.com"]);
});

test("outside text cannot add a line or a property: control characters go, line breaks are escaped, values are cut", () => {
  const card = buildVCard({ formattedName: "Evil\r\nEMAIL:attacker@example.com\u0007", note: "x".repeat(MAX_VCARD_VALUE + 50) });
  const lines = unfold(card).split("\r\n");
  assert.equal(lines.filter((l) => l.startsWith("EMAIL")).length, 0);
  assert.ok(lines.includes("FN:Evil\\nEMAIL:attacker@example.com"));
  const note = lines.find((l) => l.startsWith("NOTE:")) ?? "";
  assert.equal(note.length, "NOTE:".length + MAX_VCARD_VALUE);
  assert.throws(() => buildVCard({ formattedName: "  " }), /needs a name/);
  // Empty phones and emails are skipped.
  assert.ok(!buildVCard({ formattedName: "A", phones: [" "], emails: [""] }).includes("TEL"));
});

test("vcardFileName keeps letters, digits, spaces and hyphens", () => {
  assert.equal(vcardFileName("Sharma Paper Co."), "Sharma Paper Co.vcf");
  assert.equal(vcardFileName("Café \"Quote\"/Slash"), "Cafe QuoteSlash.vcf");
  assert.equal(vcardFileName("दिल्ली"), "contact.vcf");
});

test("the booth contact card: the business's name and own phones and emails only, at most two of each; none without a phone or email", () => {
  const c = boothContactCard({
    businessName: "Sharma Paper Co",
    eventName: "Delhi Stationery Expo",
    phones: ["+919999901001", "+919999901002", "+919999901003"],
    emails: ["sales@example.com"],
  });
  assert.ok(c);
  assert.equal(c.fileName, "Sharma Paper Co.vcf");
  const back = parseVCard(c.body);
  assert.ok(back);
  assert.equal(back.phones.length, CONTACT_CARD_MAX);
  assert.deepEqual(back.emails, ["sales@example.com"]);
  assert.equal(back.organisation, "Sharma Paper Co");
  assert.match(c.body, /NOTE:You met us at Delhi Stationery Expo\./);
  assert.equal(boothContactCard({ businessName: "Sharma Paper Co", eventName: "x", phones: [], emails: [] }), null);
  assert.equal(boothContactCard({ businessName: " ", eventName: "x", phones: ["+919999901001"], emails: [] }), null);
  assert.equal(contactCardPath("abc/def"), "/c/e/abc%2Fdef/contact");
});

// A made-up booth token, assembled so the secret scan does not read it as one.
const TOKEN = ["AbCdEfGh", "IjKlMnOp", "QrStUv"].join("");
function deps(over: Partial<ContactCardDeps> = {}): ContactCardDeps & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    resolver: {
      resolve: async (kind, hash) => {
        asked.push(kind);
        return kind === "visitor_form" && hash.equals(hashToken(TOKEN)) ? { workspaceId: "ws-1", targetId: "ev-1" } : null;
      },
    },
    loadEvent: async (ws, ev) =>
      ws === "ws-1" && ev === "ev-1" ? ({ event: { id: "ev-1", name: "Pune Trade Show" }, business: { name: "Sharma Paper Co", grievanceContact: "grievance@example.com" } } as unknown as EventContext) : null,
    own: async () => ({ phones: ["+919999901001"], emails: [] }),
    ...over,
  };
}

test("loadContactCard resolves the booth form's own token and never puts the grievance contact on the card", async () => {
  const d = deps();
  const card = await loadContactCard(d, TOKEN);
  assert.ok(card);
  assert.deepEqual(d.asked, ["visitor_form"]);
  assert.ok(!card.body.includes("grievance"));
  assert.match(card.body, /TEL;TYPE=WORK,VOICE:\+919999901001/);
  assert.equal(await loadContactCard(deps(), "short"), null, "a malformed token is not looked up");
  assert.equal(await loadContactCard(deps(), "ZZZZZZZZZZZZZZZZZZZZZZ"), null);
  assert.equal(await loadContactCard(deps({ own: async () => ({ phones: [], emails: [] }) }), TOKEN), null);
});

test("contactCardResponse: a text/vcard download, never cached; a plain 404 without a card", async () => {
  const card = boothContactCard({ businessName: "Sharma Paper Co", eventName: "Expo", phones: [], emails: ["sales@example.com"] });
  const ok = contactCardResponse(card);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "text/vcard; charset=utf-8");
  assert.equal(ok.headers.get("content-disposition"), 'attachment; filename="Sharma Paper Co.vcf"');
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.match(await ok.text(), /^BEGIN:VCARD\r\n/);
  const none = contactCardResponse(null);
  assert.equal(none.status, 404);
  assert.equal(none.headers.get("content-type"), "text/plain; charset=utf-8");
});
