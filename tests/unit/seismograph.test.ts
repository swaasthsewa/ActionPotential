// CR1-R36.2 (CR-01 task 28.1, page spec D4 "Silence seismograph"): the seismograph is drawn from the deal's real interaction
// dates with fixed Clock readings: x from the first touch to now, spikes by direction, the flat quiet line to x 535, the
// resurrection arc, the quote marker at the interaction holding the quote, "n days quiet" and the role="img" label.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NOW_X, RESURRECTION_ARC, SEISMO_VIEWBOX, SPARK_LABEL, START_X, seismograph, spikeKind, type SeismoInteraction } from "../../src/views/seismograph.ts";

const NOW = new Date("2026-12-01T06:30:00Z");
const DAY = 86_400_000;
const ago = (d: number): string => new Date(NOW.getTime() - d * DAY).toISOString();
const touch = (id: string, daysAgo: number, direction: string, channel = "email"): SeismoInteraction => ({ id, at: ago(daysAgo), direction, channel });

/** Points of the polyline as [x, y] pairs. */
const pairs = (points: string): [number, number][] => points.split(" ").map((p) => p.split(",").map(Number) as [number, number]);

test("many interactions: x runs from the first touch to now, spikes by direction, then the flat quiet line to x 535", () => {
  const list = [touch("a", 240, "inbound"), touch("b", 234, "outbound"), touch("c", 228, "outbound", "meeting"), touch("d", 156, "outbound"), touch("e", 120, "inbound", "whatsapp")];
  const m = seismograph({ interactions: list, quote: { interactionId: "d", at: ago(156), label: "Quoted ₹2,00,000" }, now: NOW });
  assert.equal(m.viewBox, SEISMO_VIEWBOX);
  assert.equal(m.viewBox, "0 0 680 96");
  assert.equal(m.arc, RESURRECTION_ARC);
  assert.equal(m.arc, "M 535,68 Q 595,12 652,48");
  assert.deepEqual(m.spikes.map((s) => [s.id, s.kind]), [["a", "inbound"], ["b", "outbound"], ["c", "meeting"], ["d", "outbound"], ["e", "inbound"]]);
  assert.equal(m.spikes[0].x, START_X, "the first touch is at the start");
  // 120 of 240 days have passed at the last touch: half way from x 16 to x 535.
  assert.equal(m.spikes[4].x, 275.5);
  for (const s of m.spikes) {
    if (s.kind === "inbound") assert.ok(s.y >= 18 && s.y <= 28, `inbound peak ${s.y}`);
    if (s.kind === "outbound") assert.equal(s.y, 76);
  }
  const meeting = m.spikes.find((s) => s.kind === "meeting");
  assert.ok(meeting && meeting.y < 18, "a meeting is taller than any inbound spike");
  const pts = pairs(m.points);
  assert.deepEqual(pts[pts.length - 1], [NOW_X, 68], "the line ends on the baseline at x 535");
  assert.deepEqual(pts[pts.length - 2], [279.5, 68], "and is flat from the foot of the last spike");
  for (let i = 1; i < pts.length; i++) assert.ok(pts[i][0] >= pts[i - 1][0], "the line never runs backwards");
  assert.equal(m.daysQuiet, 120);
  assert.deepEqual(m.quiet, { text: "120 days quiet", x: 407.3, y: 56 });
  assert.equal(m.quote?.x, m.spikes[3].x, "the quote marker sits at the interaction holding the quote");
  assert.equal(m.quote?.label, "Quoted ₹2,00,000");
  assert.equal(m.spark.label, SPARK_LABEL);
  assert.equal(m.spark.label, "A respectful way back in");
  assert.equal(m.label, "Activity from 5 Apr to 3 Aug, then 120 days with no reply. Quoted ₹2,00,000 on 28 Jun.");
});

test("one interaction: a single spike at the start and the label names the one day", () => {
  const m = seismograph({ interactions: [touch("only", 50, "inbound", "whatsapp")], quote: null, now: NOW });
  assert.equal(m.spikes.length, 1);
  assert.equal(m.spikes[0].x, START_X);
  assert.equal(m.daysQuiet, 50);
  assert.equal(m.quote, null);
  assert.equal(m.label, "One day of activity on 12 Oct, then 50 days with no reply");
});

test("no interactions: a flat baseline, the quiet days from the deal, and a plain label", () => {
  const m = seismograph({ interactions: [], quote: null, now: NOW, quietSince: ago(60) });
  assert.deepEqual(m.spikes, []);
  assert.deepEqual(pairs(m.points), [[12, 68], [NOW_X, 68]]);
  assert.equal(m.daysQuiet, 60);
  assert.equal(m.quiet?.text, "60 days quiet");
  assert.equal(m.label, "No messages or meetings on record, and 60 days with no reply");
  const none = seismograph({ interactions: [], quote: null, now: NOW });
  assert.equal(none.quiet, null);
  assert.equal(none.daysQuiet, 0);
  assert.equal(none.label, "No messages or meetings on record");
});

test("a quote with no date has no marker, and the label says the date is not on record", () => {
  const m = seismograph({ interactions: [touch("a", 200, "inbound"), touch("b", 100, "inbound")], quote: { interactionId: null, at: null, label: "Quoted ₹65,000" }, now: NOW });
  assert.equal(m.quote, null);
  assert.match(m.label, /Quoted ₹65,000, date not on record\.$/);
  // A quote known only by its date is placed at that date.
  const dated = seismograph({ interactions: [touch("a", 200, "inbound"), touch("b", 100, "inbound")], quote: { interactionId: null, at: ago(150), label: "Quoted ₹65,000" }, now: NOW });
  assert.equal(dated.quote?.x, 145.8);
});

test("mentions and unreadable dates are not drawn, later times are drawn at now, and a year is shown when it differs", () => {
  const m = seismograph({
    interactions: [touch("old", 400, "inbound"), { id: "bad", at: "not a date", direction: "inbound", channel: "email" }, touch("m", 300, "mention"), touch("met", 380, "met", "capture"), { id: "future", at: new Date(NOW.getTime() + DAY).toISOString(), direction: "outbound", channel: "email" }],
    quote: null,
    now: NOW,
  });
  assert.deepEqual(m.spikes.map((s) => s.id), ["old", "met", "future"]);
  assert.equal(m.spikes[1].kind, "meeting");
  assert.equal(m.spikes[2].x, NOW_X);
  assert.equal(m.daysQuiet, 0);
  assert.equal(m.label, "Activity from 27 Oct 2025 to 1 Dec, then 0 days with no reply");
  assert.equal(spikeKind({ direction: "mention", channel: "email" }), null);
});

test("spikes close together share their feet and stay inside the chart", () => {
  const list = Array.from({ length: 30 }, (_, i) => touch(`i${i}`, 90 - i, i % 2 ? "outbound" : "inbound", "whatsapp"));
  const m = seismograph({ interactions: list, quote: null, now: NOW });
  const pts = pairs(m.points);
  for (let i = 1; i < pts.length; i++) assert.ok(pts[i][0] >= pts[i - 1][0]);
  for (const [x, y] of pts) assert.ok(x >= 0 && x <= 680 && y >= 0 && y <= 96);
});
