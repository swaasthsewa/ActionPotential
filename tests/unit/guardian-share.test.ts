// CR2-R13.2 (W1-F2): the guardian link page offers "Share on WhatsApp" (wa.me with prefilled plain text, no phone number in
// the URL) and a QR of the link beside Copy. Nothing else than a guardian link is ever shared, and the App sends nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { guardianShare, guardianShareText, SHARE_NOTE, whatsappShareUrl } from "../../src/views/guardian-share.ts";
import { readQr } from "./qr-decode.ts";
import { boothQr } from "../../src/views/booth-qr.ts";

const LINK = "https://app.example.com/c/g/AbCdEfGhIjKlMnOpQrStUv";

test("the WhatsApp link is wa.me with the prefilled text and no phone number", () => {
  const share = guardianShare(LINK, "BrightFuture Admissions");
  assert.ok(share);
  assert.match(share.whatsappUrl, /^https:\/\/wa\.me\/\?text=[^&#]+$/);
  const url = new URL(share.whatsappUrl);
  assert.equal(url.host, "wa.me");
  assert.equal(url.pathname, "/", "no number in the path: the student picks the chat");
  assert.deepEqual([...url.searchParams.keys()], ["text"]);
  assert.equal(url.searchParams.get("text"), share.text);
  assert.ok(share.text.endsWith(LINK), "the text carries the link");
  assert.match(share.text, /^BrightFuture Admissions needs a parent or guardian to agree/);
});

test("the text is plain: no exclamation mark, no phone number, and it names a business even without one", () => {
  const text = guardianShareText(LINK, null);
  assert.match(text, /^A business I met needs a parent or guardian/);
  assert.equal(guardianShareText(LINK, "  "), text);
  for (const t of [text, guardianShareText(LINK, "Asha Traders"), SHARE_NOTE]) {
    assert.doesNotMatch(t, /!/);
    assert.doesNotMatch(t.replace(LINK, ""), /\d{5}|\+\d/, "no phone number");
  }
});

test("special characters in the text are encoded, so the link survives the round trip", () => {
  const url = whatsappShareUrl("Ask & decide: https://app.example.com/c/g/x?y=1#z");
  assert.equal(new URL(url).searchParams.get("text"), "Ask & decide: https://app.example.com/c/g/x?y=1#z");
  assert.doesNotMatch(url.slice("https://wa.me/?text=".length), /[ &#?]/);
});

test("the QR decodes back to the guardian link", () => {
  const share = guardianShare(LINK, "Asha Traders");
  assert.ok(share?.qr);
  const qr = boothQr(LINK);
  assert.ok(qr);
  assert.deepEqual(share.qr, { size: qr.size, path: qr.path });
  assert.equal(readQr(qr.modules).text, LINK);
});

test("anything that is not a guardian link gets no share button and no QR", () => {
  for (const bad of [null, "", "https://app.example.com/c/r/AbCdEfGhIjKlMnOpQrStUv", "javascript:alert(1)", `${LINK}/extra`, "https://wa.me/919999901031"]) {
    assert.equal(guardianShare(bad, "Asha Traders"), null, String(bad));
  }
});
