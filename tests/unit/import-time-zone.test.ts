// WhatsApp times are read in the Workspace's time zone and stored as UTC instants (W1-G1). CR2-R14.1
// IST fixture (Asia/Kolkata, UTC+05:30, the workspaces.timezone default) in the 24-hour Android and the 12-hour iPhone export
// formats, with messages just after and just before midnight. Synthetic names and the reserved +91 99999 0xxxx range.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/modules/import-whatsapp/index.ts";
import { answerWhatsapp, chatWindows, startImport, type ImportRow, type ImportWriteStore, type NewSourceItem } from "../../src/modules/imports/index.ts";
import { conversationMessages, interactionRows, promiseLines, type ConversationItem } from "../../src/modules/imports/conversation.ts";
import { DEFAULT_TIME_ZONE, knownTimeZone, utcToWall, zonedToUtc } from "../../src/modules/imports/time-zone.ts";
import type { IdentityPerson } from "../../src/modules/identity/index.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const MEMBER = "44444444-4444-4444-8444-444444444444";

/** 24-hour Android export. */
const ANDROID = [
  "24/03/2024, 23:50 - Asha: Can you send the quote tonight?",
  "25/03/2024, 00:15 - Ravi: Yes. I will send the revised quote tomorrow",
  "25/03/2024, 09:30 - Asha: Thank you",
].join("\n");

/** The same chat as a 12-hour iPhone export. */
const IPHONE = [
  "[24/03/2024, 11:50:00 PM] Asha: Can you send the quote tonight?",
  "[25/03/2024, 12:15:00 AM] Ravi: Yes. I will send the revised quote tomorrow",
  "[25/03/2024, 9:30:00 AM] Asha: Thank you",
].join("\n");

const toItem = (w: NewSourceItem, i = 0): ConversationItem => ({
  id: `a${i}`,
  uuid: `10000000-0000-4000-8000-00000000000${i}`,
  kind: w.kind,
  occurredAt: w.occurredAt,
  authorLabel: w.authorLabel,
  text: w.text,
});

test("zonedToUtc reads a wall-clock time in a zone, including the hour after midnight in IST", () => {
  assert.equal(DEFAULT_TIME_ZONE, "Asia/Kolkata");
  assert.equal(zonedToUtc("2024-03-25T00:15:00"), "2024-03-24T18:45:00.000Z");
  assert.equal(zonedToUtc("2024-03-24T23:50:00", "Asia/Kolkata"), "2024-03-24T18:20:00.000Z");
  assert.equal(zonedToUtc("2024-03-25T05:29", "Asia/Kolkata"), "2024-03-24T23:59:00.000Z");
  assert.equal(zonedToUtc("2024-03-25T05:30", "Asia/Kolkata"), "2024-03-25T00:00:00.000Z");
  assert.equal(zonedToUtc("2024-03-25T10:00:00", "UTC"), "2024-03-25T10:00:00.000Z");
  // A zone with daylight saving: London is UTC+0 in January and UTC+1 in July.
  assert.equal(zonedToUtc("2024-01-10T10:00:00", "Europe/London"), "2024-01-10T10:00:00.000Z");
  assert.equal(zonedToUtc("2024-07-10T10:00:00", "Europe/London"), "2024-07-10T09:00:00.000Z");
  assert.equal(zonedToUtc("2024-03-25T10:00:00", "Asia/Kathmandu"), "2024-03-25T04:15:00.000Z");
  // An unknown zone falls back to the default; text that is not a time gives null.
  assert.equal(knownTimeZone("Not/AZone"), "Asia/Kolkata");
  assert.equal(knownTimeZone(""), "Asia/Kolkata");
  assert.equal(zonedToUtc("2024-03-25T00:15:00", "Not/AZone"), "2024-03-24T18:45:00.000Z");
  assert.equal(zonedToUtc("yesterday"), null);
  assert.equal(zonedToUtc(null), null);
  assert.equal(utcToWall("2024-03-24T18:45:00.000Z", "Asia/Kolkata"), "2024-03-25T00:15");
});

for (const [name, file] of [["24-hour Android", ANDROID], ["12-hour iPhone", IPHONE]] as const) {
  test(`a ${name} export near midnight is stored as the right UTC instants and keeps its local times in the text`, () => {
    const [w] = chatWindows(parse(file), "Ravi");
    // The window starts at 23:50 IST on 24 March, which is 18:20 UTC the same day.
    assert.equal(w!.occurredAt, "2024-03-24T18:20:00.000Z");
    assert.match(w!.text, /^\[2024-03-24 23:50\] Asha: /);
    assert.match(w!.text, /\n\[2024-03-25 00:15\] You: Yes\./);
    const msgs = conversationMessages(toItem(w!));
    assert.deepEqual(
      msgs.map((m) => [m.direction, m.at, m.wall]),
      [
        ["inbound", "2024-03-24T18:20:00.000Z", "2024-03-24T23:50"],
        ["outbound", "2024-03-24T18:45:00.000Z", "2024-03-25T00:15"],
        ["inbound", "2024-03-25T04:00:00.000Z", "2024-03-25T09:30"],
      ],
    );
    // The interactions carry the same instants.
    const person: IdentityPerson = { id: "p_a0", name: "Asha", organisation: null, emails: [], phones: [], facts: [], sourceItemIds: ["a0"] };
    const rows = interactionRows(WS, "imp", [toItem(w!)], new Map([["a0", person]]));
    assert.deepEqual(rows.map((r) => r.occurredAt), ["2024-03-24T18:20:00.000Z", "2024-03-24T18:45:00.000Z", "2024-03-25T04:00:00.000Z"]);
  });
}

test("a promise made at 00:15 IST counts from the local day it was said, not the UTC day before", () => {
  const [w] = chatWindows(parse(ANDROID), "Ravi");
  const item = toItem(w!);
  const [line] = promiseLines([{ id: "f1", sourceId: item.id, value: "send the revised quote tomorrow", quote: "I will send the revised quote tomorrow" }], [item]);
  assert.equal(line!.who, "You");
  assert.equal(line!.saidOn, "2024-03-25");
  assert.equal(line!.due, "2024-03-26");
});

test("the Workspace's own zone is used when it is not IST, and other zones read the same file differently", () => {
  const [ist] = chatWindows(parse(ANDROID), "Ravi");
  const [dubai] = chatWindows(parse(ANDROID), "Ravi", { timeZone: "Asia/Dubai" });
  assert.equal(ist!.occurredAt, "2024-03-24T18:20:00.000Z");
  assert.equal(dubai!.occurredAt, "2024-03-24T19:50:00.000Z");
  assert.equal(dubai!.text, ist!.text, "the window text keeps the times as written");
  const msgs = conversationMessages(toItem(dubai!), "Asia/Dubai");
  assert.equal(msgs[1]!.at, "2024-03-24T20:15:00.000Z");
});

test("rows of an older import keep their ids when its steps run again with the corrected times", () => {
  // Before CR-02 a message's row key held its local time with a "Z"; the key is unchanged, so a rerun updates the old rows
  // (their occurred_at moves to the right instant) instead of adding a second copy.
  const [w] = chatWindows(parse(ANDROID), "Ravi");
  const person: IdentityPerson = { id: "p_a0", name: "Asha", organisation: null, emails: [], phones: [], facts: [], sourceItemIds: ["a0"] };
  const a = interactionRows(WS, "imp", [toItem(w!)], new Map([["a0", person]]));
  const b = interactionRows(WS, "imp", [toItem(w!)], new Map([["a0", person]]), "Asia/Dubai");
  assert.deepEqual(a.map((r) => r.id), b.map((r) => r.id));
  assert.notDeepEqual(a.map((r) => r.occurredAt), b.map((r) => r.occurredAt));
});

test("answering an import reads its chat in the Workspace's zone from the store", async () => {
  const rows = new Map<string, ImportRow>();
  const written = new Map<string, NewSourceItem[]>();
  const store = (timeZone?: string): ImportWriteStore => ({
    async create(_ws, i) {
      const id = `00000000-0000-4000-8000-00000000000${rows.size + 1}`;
      rows.set(id, { id, source: i.source, status: i.status, counts: i.counts, pendingText: i.pendingText });
      return { id, created: true };
    },
    async get(_ws, id) {
      const r = rows.get(id);
      return r ? { ...r, timeZone } : null;
    },
    async finish(_ws, id, r) {
      written.set(id, r.items);
      const row = rows.get(id)!;
      rows.set(id, { ...row, status: r.status, pendingText: null });
      return true;
    },
  });
  for (const [zone, first] of [[undefined, "2024-03-24T18:20:00.000Z"], ["Asia/Kolkata", "2024-03-24T18:20:00.000Z"], ["UTC", "2024-03-24T23:50:00.000Z"]] as const) {
    const s = store(zone);
    const started = await startImport(s, WS, MEMBER, "whatsapp", new TextEncoder().encode(ANDROID));
    assert.ok(started.ok);
    const id = started.ok ? started.id : "";
    assert.deepEqual(await answerWhatsapp(s, WS, id, MEMBER, { me: "Ravi" }), { ok: true, status: "processing" });
    assert.equal(written.get(id)![0]!.occurredAt, first, String(zone));
  }
});
