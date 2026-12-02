// Card X-ray view-model (CR-01 task 26.1): CR1-R34.1 to CR1-R34.3, AC-R31, AC-R34.13. The drawn 400 x 230 card, the reticle
// on the photo or on the drawn card, the rows with their confidence, and the captions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFIRM_LABEL, DRAWN_CARD, PHOTO_PURGE_NOTE, cardValues, drawnCard, fitText, reticleFor, xrayCaption, xrayRows } from "../../src/views/card-xray.ts";
import type { CardField, ExtractedCard } from "../../src/modules/cards/index.ts";

const f = (value: string, confidence: number, n: number): CardField => ({ value, confidence, regionId: `r${n}`, box: { x: 0.08, y: 0.12 + n * 0.13, width: 0.8, height: 0.1 } });
const CARD: ExtractedCard = {
  cardId: "c1",
  name: f("Rohan Mehta", 0.97, 0),
  title: f("Purchase Manager", 0.88, 1),
  organisation: f("Apex Engineering", 0.93, 2),
  phones: [f("+91 99999 01054", 0.95, 3)],
  emails: [f("rohan.mehta@apex-engineering.example.com", 0.6, 4)],
  website: f("www.apex-engineering.example.com", 0.9, 5),
  address: null,
  other: [],
};

test("the drawn card has the logo initials and one line per field, inside the 400 x 230 card", () => {
  const d = drawnCard(cardValues(CARD, {}));
  assert.equal(d.initials, "RM");
  assert.deepEqual(d.texts.map((t) => [t.id, t.x, t.y, t.className]), [
    ["name:0", 92, 42, "xray-name"],
    ["title:0", 92, 65, "xray-role"],
    ["organisation:0", 24, 108, "xray-org"],
    ["phone:0", 24, 150, "xray-contact"],
    ["email:0", 24, 182, "xray-contact"],
    ["website:0", 24, 210, "xray-web"],
  ]);
  for (const [id, b] of Object.entries(d.boxes)) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= DRAWN_CARD.width && b.y + b.height <= DRAWN_CARD.height, `${id} stays on the card`);
  }
  // Boxes go down the card in reading order, so the reticle visibly moves between fields.
  const ys = ["name:0", "title:0", "organisation:0", "phone:0", "email:0"].map((id) => d.boxes[id]!.y);
  assert.deepEqual([...ys].sort((a, b) => a - b), ys);
  assert.equal(d.label, "Business card of Rohan Mehta, drawn from what was read");
});

test("long values are cut to fit their line; an empty field draws nothing", () => {
  const d = drawnCard({ name: "A very long name that would never fit on one card line at all", title: "", organisation: "Org" });
  assert.ok(d.texts[0]!.text.endsWith("…"));
  assert.ok(d.texts[0]!.text.length <= 30);
  assert.deepEqual(d.texts.map((t) => t.id), ["name:0", "organisation:0"]);
  assert.equal(fitText("abc", 1), "");
  assert.equal(fitText("  a   b  ", 10), "a b");
});

test("without a reading, the saved fields are drawn and listed with no confidence", () => {
  const fields = { name: "Priya Nair", organisation: "Nair Books", email: "priya.nair@nair-books.example.com", followUp: "x" };
  assert.deepEqual(cardValues(null, fields), { name: "Priya Nair", title: "", organisation: "Nair Books", phone: "", email: "priya.nair@nair-books.example.com", website: "" });
  assert.deepEqual(xrayRows(null, fields).map((r) => [r.id, r.confidence]), [["name:0", null], ["organisation:0", null], ["email:0", null]]);
});

test("with a reading, each row carries its confidence and a low one asks for a check (CR1-R34.3)", () => {
  const rows = xrayRows(CARD, {});
  assert.deepEqual(rows.map((r) => [r.id, r.confidence, r.needsCheck]), [
    ["name:0", "97% sure", false],
    ["title:0", "88% sure", false],
    ["organisation:0", "93% sure", false],
    ["phone:0", "95% sure", false],
    ["email:0", "60% sure", true],
    ["website:0", "90% sure", false],
  ]);
});

test("the reticle sits on the read region of the photo, or on the drawn line, and nowhere for no target (CR1-R34.2)", () => {
  const drawn = drawnCard(cardValues(CARD, {}));
  assert.deepEqual(reticleFor("organisation:0", { photo: true, card: CARD, drawn }), { x: 80, y: 380, width: 800, height: 100 });
  assert.deepEqual(reticleFor("organisation:0", { photo: false, card: CARD, drawn }), drawn.boxes["organisation:0"]);
  assert.equal(reticleFor(null, { photo: true, card: CARD, drawn }), null);
  assert.equal(reticleFor("address:0", { photo: false, card: CARD, drawn }), null);
  assert.equal(reticleFor("name:0", { photo: true, card: null, drawn }), null, "a photo with no regions has nothing to outline");
});

test("captions say where the outline is in words, on the photo or on the drawn card", () => {
  assert.equal(xrayCaption(null, true), "Select a detail to see where it was read on the photo.");
  assert.equal(xrayCaption("Name", true), 'Outlined on the photo: where "Name" was read.');
  assert.equal(xrayCaption("Name", false), 'Outlined on the card: where "Name" was read.');
  assert.equal(CONFIRM_LABEL, "Confirm card and delete raw photo");
  assert.equal(PHOTO_PURGE_NOTE, "Unconfirmed card photos are deleted after 7 days.");
});
