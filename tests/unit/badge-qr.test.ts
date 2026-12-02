// Badge QR parsing (original task 47; CR-01 task 50.2). AC-R3.6, CR1-R44.2. vCard 2.1, 3.0 and 4.0 and MECARD, including folded
// lines, escapes, charsets, quoted-printable and base64 values, and malformed input, which never throws.
import { test } from "node:test";
import assert from "node:assert/strict";
import { asBadgeContact, badgeCard, isContact, MAX_BADGE_LIST, MAX_BADGE_TEXT, MAX_BADGE_VALUE, parseBadgeQr, parseMecard, parseVCard } from "../../src/modules/cards/badge-qr.ts";

const contact = (text: string) => {
  const r = parseBadgeQr(text);
  assert.equal(r.kind, "contact", `expected a contact in ${JSON.stringify(text.slice(0, 60))}`);
  if (r.kind !== "contact") throw new Error("not a contact");
  return r.contact;
};

test("vCard 3.0: FN, ORG, TITLE, TEL, EMAIL, URL and ADR with CRLF line endings", () => {
  const c = contact(
    [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:Reddy;Kavya;;;",
      "FN:Kavya Reddy",
      "ORG:Reddy International School;Purchase",
      "TITLE:Head of Purchase",
      "TEL;TYPE=WORK,VOICE:+91 99999 01101",
      "EMAIL;TYPE=INTERNET:kavya@reddy-school.example.com",
      "URL:https://www.reddy-school.example.com",
      "ADR;TYPE=WORK:;;12 MG Road;Bengaluru;KA;560001;India",
      "END:VCARD",
    ].join("\r\n"),
  );
  assert.deepEqual(c, {
    format: "vcard",
    name: "Kavya Reddy",
    title: "Head of Purchase",
    organisation: "Reddy International School, Purchase",
    phones: ["+91 99999 01101"],
    emails: ["kavya@reddy-school.example.com"],
    website: "https://www.reddy-school.example.com",
    address: "12 MG Road, Bengaluru, KA, 560001, India",
    note: null,
  });
});

test("vCard 4.0: tel: and mailto: URIs, quoted parameter values, PREF first, and grouped names", () => {
  const c = contact(
    [
      "BEGIN:VCARD",
      "VERSION:4.0",
      "FN:Arjun Nair",
      'TEL;VALUE=uri;TYPE="voice,cell":tel:+91-99999-01102;ext=12',
      "TEL;VALUE=uri;PREF=1;TYPE=work:tel:+91-99999-01199",
      "item1.EMAIL;TYPE=work:mailto:arjun.nair@nair-school.example.com",
      'ORG;SORT-AS="Nair":Nair Public School',
      "END:VCARD",
    ].join("\n"),
  );
  assert.deepEqual(c.phones, ["+91-99999-01199", "+91-99999-01102"]);
  assert.deepEqual(c.emails, ["arjun.nair@nair-school.example.com"]);
  assert.equal(c.organisation, "Nair Public School");
});

test("vCard 2.1: bare types, PREF, CHARSET with QUOTED-PRINTABLE and soft line breaks", () => {
  const c = contact(
    [
      "BEGIN:VCARD",
      "VERSION:2.1",
      "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Jos=C3=A9;Ana",
      "ORG;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:Caf=C3=A9 Sup=",
      "plies",
      "TEL;WORK;VOICE:+91 99999 01120",
      "TEL;CELL;PREF:+91 99999 01121",
      "EMAIL;INTERNET:ana@cafe.example.com",
      "END:VCARD",
    ].join("\r\n"),
  );
  assert.equal(c.name, "Ana José", "built from N when FN is absent: given then family");
  assert.equal(c.organisation, "Café Supplies");
  assert.deepEqual(c.phones, ["+91 99999 01121", "+91 99999 01120"]);
});

test("vCard 2.1: a Latin-1 charset and a BASE64 value decode to text", () => {
  const latin1 = contact("BEGIN:VCARD\nVERSION:2.1\nFN;CHARSET=ISO-8859-1;ENCODING=QUOTED-PRINTABLE:Ren=E9e Roy\nTEL:+91 99999 01130\nEND:VCARD");
  assert.equal(latin1.name, "Renée Roy");
  const b64 = contact(`BEGIN:VCARD\nVERSION:3.0\nFN;ENCODING=b;CHARSET=utf-8:${Buffer.from("Zoë Shah").toString("base64")}\nEMAIL:zoe@shah.example.com\nEND:VCARD`);
  assert.equal(b64.name, "Zoë Shah");
  const unknown = contact("BEGIN:VCARD\nFN;CHARSET=x-made-up;ENCODING=QUOTED-PRINTABLE:Meera=20Iyer\nEND:VCARD");
  assert.equal(unknown.name, "Meera Iyer", "an unknown charset reads as UTF-8");
});

test("folded lines are joined, escapes are read and structured values split on unescaped semicolons only", () => {
  const c = contact(
    [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "FN:Farah",
      "  Khan",
      "ORG:Khan Stationers\\, Books \\; Gifts",
      "TITLE:Store Manager\\nNorth wing",
      "NOTE:Back slash \\\\ kept",
      "ADR:;;Shop 4\\, Main Bazaar;Pune;;411001;",
      "TEL:+91 99999 01103",
      "END:VCARD",
    ].join("\n"),
  );
  assert.equal(c.name, "Farah Khan");
  assert.equal(c.organisation, "Khan Stationers, Books ; Gifts");
  assert.equal(c.title, "Store Manager North wing");
  assert.equal(c.note, "Back slash \\ kept");
  assert.equal(c.address, "Shop 4, Main Bazaar, Pune, 411001");
});

test("a tab fold, lower-case property names, ROLE when there is no TITLE, and only the first card is read", () => {
  const c = contact(
    "begin:vcard\nversion:3.0\nfn:Vikram\n\t Joshi\nrole:Administrator\ntel:+91 99999 01104\nend:vcard\nBEGIN:VCARD\nFN:Someone Else\nTEL:+91 99999 01999\nEND:VCARD",
  );
  assert.deepEqual([c.name, c.title, c.phones], ["Vikram Joshi", "Administrator", ["+91 99999 01104"]]);
});

test("a nested vCard (2.1 AGENT) does not lend its lines to the person", () => {
  const c = contact("BEGIN:VCARD\nFN:Suresh Pillai\nAGENT:\nBEGIN:VCARD\nFN:Assistant\nTEL:+91 99999 01998\nEND:VCARD\nTEL:+91 99999 01106\nEND:VCARD");
  assert.equal(c.name, "Suresh Pillai");
  assert.deepEqual(c.phones, []);
});

test("MECARD: N as Family,Given, ORG, TEL, EMAIL, URL with an escaped colon, NOTE with an escaped semicolon", () => {
  const c = contact("MECARD:N:Das,Ananya;ORG:Das College of Arts;TEL:+919999901105;EMAIL:ananya.das@das-college.example.com;URL:https\\://das-college.example.com;NOTE:Prefers email\\; mornings;ADR:Kolkata,West Bengal;;");
  assert.deepEqual(c, {
    format: "mecard",
    name: "Ananya Das",
    title: null,
    organisation: "Das College of Arts",
    phones: ["+919999901105"],
    emails: ["ananya.das@das-college.example.com"],
    website: "https://das-college.example.com",
    address: "Kolkata, West Bengal",
    note: "Prefers email; mornings",
  });
});

test("MECARD: lower-case prefix, one name part, repeated TEL and empty fields", () => {
  const c = contact("mecard:N:Rahul;;TEL:+91 99999 01140;TEL:+91 99999 01141;TEL:+91 99999 01140;EMAIL:not-an-email;;");
  assert.deepEqual([c.name, c.phones, c.emails], ["Rahul", ["+91 99999 01140", "+91 99999 01141"], []]);
  assert.equal(parseMecard("BEGIN:VCARD"), null);
  assert.equal(parseVCard("MECARD:N:A;;"), null);
});

test("a link or plain text is not a contact, so the photo is read instead", () => {
  assert.deepEqual(parseBadgeQr("https://expo.example.com/badge/1234"), { kind: "url", url: "https://expo.example.com/badge/1234" });
  assert.deepEqual(parseBadgeQr("www.expo.example.com"), { kind: "url", url: "www.expo.example.com" });
  assert.deepEqual(parseBadgeQr("VISITOR 1234 HALL B"), { kind: "text" });
  assert.deepEqual(parseBadgeQr("   "), { kind: "empty" });
  assert.deepEqual(parseBadgeQr(""), { kind: "empty" });
  assert.deepEqual(parseBadgeQr(null), { kind: "empty" });
  assert.deepEqual(parseBadgeQr(42), { kind: "empty" });
  // A card with nothing that names or reaches the person is not a contact either.
  assert.deepEqual(parseBadgeQr("BEGIN:VCARD\nVERSION:3.0\nURL:https://example.com\nEND:VCARD"), { kind: "text" });
  assert.deepEqual(parseBadgeQr("MECARD:NOTE:hello;;"), { kind: "text" });
});

test("malformed input never throws and keeps what can be read", () => {
  const junk = [
    "BEGIN:VCARD",
    "BEGIN:VCARD\n",
    "BEGIN:VCARD\nFN\nTEL;;;:\n:\n;;;\nEND:VCARD",
    "BEGIN:VCARD\nFN;CHARSET=utf-8;ENCODING=QUOTED-PRINTABLE:=ZZ=4\nEND:VCARD",
    "BEGIN:VCARD\nFN;ENCODING=BASE64:@@@not base64@@@\nEND:VCARD",
    'BEGIN:VCARD\nFN;X-Q="unterminated:Asha\nEND:VCARD',
    "BEGIN:VCARD\n\u0000\u0001FN:\u0007Asha\u0000 Rao\nEND:VCARD",
    "MECARD:",
    "MECARD:N",
    "MECARD:N:\\",
    "MECARD:::;;;:;",
    "\uFEFFBEGIN:VCARD\nFN:Bom Person\nEND:VCARD",
    "x".repeat(MAX_BADGE_TEXT + 10),
    "BEGIN:VCARD\n" + "TEL:+91 99999 01150\n".repeat(400) + "END:VCARD",
  ];
  for (const j of junk) assert.doesNotThrow(() => parseBadgeQr(j), JSON.stringify(j.slice(0, 40)));
  const qp = parseVCard("BEGIN:VCARD\nFN;CHARSET=utf-8;ENCODING=QUOTED-PRINTABLE:=ZZ=4\nEND:VCARD");
  assert.equal(qp?.name, "=ZZ=4", "a broken escape is kept as written");
  assert.equal(parseVCard("BEGIN:VCARD\n\u0000\u0001FN:\u0007Asha\u0000 Rao\nEND:VCARD")?.name, "Asha Rao", "control characters become spaces");
  assert.equal(contact("\uFEFFBEGIN:VCARD\nFN:Bom Person\nEND:VCARD").name, "Bom Person");
  assert.equal(parseVCard("BEGIN:VCARD\nFN:No End\nTEL:+91 99999 01151")?.name, "No End", "a card cut short still reads");
  assert.deepEqual(parseBadgeQr("x".repeat(MAX_BADGE_TEXT + 1)), { kind: "text" }, "longer than any QR code");
});

test("values are trimmed, collapsed and cut; phones and emails are capped and de-duplicated", () => {
  const long = "A".repeat(MAX_BADGE_VALUE + 50);
  const tels = Array.from({ length: 9 }, (_, i) => `TEL:+91 99999 0116${i}`).join("\n");
  const c = contact(`BEGIN:VCARD\nFN:   Kiran    \t Rao  \nORG:${long}\n${tels}\nEMAIL:K@Rao.example.com\nEMAIL:k@rao.example.com\nEND:VCARD`);
  assert.equal(c.name, "Kiran Rao");
  assert.equal(c.organisation?.length, MAX_BADGE_VALUE);
  assert.equal(c.phones.length, MAX_BADGE_LIST);
  assert.deepEqual(c.emails, ["K@Rao.example.com"]);
});

test("badgeCard turns a contact into an extracted card read with certainty, the note as other text", () => {
  const c = contact("MECARD:N:Das,Ananya;ORG:Das College;TEL:+919999901105;EMAIL:a@das.example.com;NOTE:Hall B;;");
  const card = badgeCard("cap-1", c);
  assert.equal(card.cardId, "cap-1");
  assert.equal(card.name?.value, "Ananya Das");
  assert.equal(card.name?.confidence, 1);
  assert.equal(card.organisation?.regionId, "qr:organisation");
  assert.deepEqual(card.phones.map((p) => [p.value, p.regionId]), [["+919999901105", "qr:phone0"]]);
  assert.deepEqual(card.emails.map((e) => e.value), ["a@das.example.com"]);
  assert.deepEqual(card.other.map((o) => o.text), ["Hall B"]);
  assert.equal(card.title, null);
  for (const f of [card.name, card.organisation, ...card.phones]) assert.deepEqual(f?.box, { x: 0, y: 0, width: 1, height: 1 });
});

test("asBadgeContact re-checks a stored contact: wrong types are dropped and an empty one is refused", () => {
  const ok = asBadgeContact({ format: "mecard", name: " Ananya  Das ", phones: ["+91 1", 7, ""], emails: ["bad", "a@b.example.com"], organisation: 3 });
  assert.deepEqual(ok, { format: "mecard", name: "Ananya Das", title: null, organisation: null, phones: ["+91 1"], emails: ["a@b.example.com"], website: null, address: null, note: null });
  assert.equal(asBadgeContact({ name: "", phones: [] }), null);
  assert.equal(asBadgeContact(null), null);
  assert.equal(asBadgeContact([]), null);
  assert.equal(asBadgeContact("Ananya"), null);
  assert.equal(isContact({ format: "vcard", name: null, title: "x", organisation: null, phones: [], emails: [], website: null, address: null, note: null }), false);
});
