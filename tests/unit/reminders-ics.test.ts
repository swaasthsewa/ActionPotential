// Reminder calendar files (CR-02 W2-D3; CR2-R21.2). The RFC 5545 writer in src/modules/next-action/ics.ts and the reminder
// mapping in src/modules/next-action/calendar.ts, checked by parsing every file back with the small parser below: CRLF line
// endings only, no physical line over 75 octets, folds only on UTF-8 character boundaries, TEXT escaping of backslash,
// semicolon, comma and line breaks that round-trips, a UID from the reminder id and a host, DTSTAMP in UTC, all-day
// DTSTART;VALUE=DATE, a SUMMARY with the first name and the kind, a DESCRIPTION with the note, and never a phone or an email.
// Seeded property runs (mulberry32, FAST_CHECK_SEED to replay) over random text, including multi-byte characters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeText, foldLine, icsDate, icsNextDate, icsUtc, ICS_LINE_OCTETS, writeCalendar } from "../../src/modules/next-action/ics.ts";
import {
  calendarDay,
  firstName,
  reminderCalendar,
  reminderEvent,
  reminderSummary,
  scrubNote,
  isCalendarDate,
  uidHost,
  weekCalendar,
  weekReminders,
  type CalendarReminder,
} from "../../src/modules/next-action/calendar.ts";
import type { Reminder } from "../../src/modules/next-action/contracts.ts";

const seed = Number(process.env.FAST_CHECK_SEED ?? 20261204) >>> 0;
function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── A small RFC 5545 parser for the tests ───

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}
interface Component {
  name: string;
  props: Prop[];
  children: Component[];
}

function unescapeText(v: string): string {
  let out = "";
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (c !== "\\") {
      assert.ok(c !== ";" && c !== ",", `unescaped ${c} in TEXT`);
      out += c;
      continue;
    }
    const n = v[++i];
    if (n === "n" || n === "N") out += "\n";
    else if (n === "\\" || n === ";" || n === ",") out += n;
    else assert.fail(`bad escape \\${n}`);
  }
  return out;
}

/** Parses a calendar, asserting the physical-line rules on the way. */
function parseIcs(text: string): Component {
  assert.ok(text.endsWith("\r\n"), "ends with CRLF");
  assert.ok(!/\r(?!\n)|(?<!\r)\n/.test(text), "only CRLF line endings");
  const physical = text.slice(0, -2).split("\r\n");
  for (const line of physical) {
    assert.ok(Buffer.byteLength(line, "utf8") <= ICS_LINE_OCTETS, `line over 75 octets: ${line}`);
    // A fold never splits a character: each physical line is valid UTF-8 on its own.
    assert.equal(Buffer.from(line, "utf8").toString("utf8"), line);
    assert.ok(!line.includes("\uFFFD"));
  }
  const logical: string[] = [];
  for (const line of physical) {
    if (line.startsWith(" ") || line.startsWith("\t")) {
      assert.ok(logical.length > 0, "a continuation line follows a content line");
      logical[logical.length - 1] += line.slice(1);
    } else logical.push(line);
  }
  const stack: Component[] = [{ name: "ROOT", props: [], children: [] }];
  for (const l of logical) {
    const colon = l.indexOf(":");
    assert.ok(colon > 0, `content line has a name: ${l}`);
    const [name, ...paramParts] = l.slice(0, colon).split(";");
    const value = l.slice(colon + 1);
    const params = Object.fromEntries(paramParts.map((p) => p.split("=") as [string, string]));
    assert.match(name ?? "", /^[A-Z-]+$/);
    if (name === "BEGIN") {
      const c: Component = { name: value, props: [], children: [] };
      (stack[stack.length - 1] as Component).children.push(c);
      stack.push(c);
    } else if (name === "END") {
      assert.equal((stack.pop() as Component).name, value, "END matches BEGIN");
    } else (stack[stack.length - 1] as Component).props.push({ name: name as string, params, value });
  }
  assert.equal(stack.length, 1, "every BEGIN has an END");
  const root = stack[0] as Component;
  assert.equal(root.children.length, 1);
  return root.children[0] as Component;
}

const prop = (c: Component, name: string): Prop | undefined => c.props.find((p) => p.name === name);
const text = (c: Component, name: string): string | undefined => {
  const p = prop(c, name);
  return p ? unescapeText(p.value) : undefined;
};

const ID = "0190f0aa-0000-7000-8000-000000000001";
const PERSON = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const AT = new Date(Date.UTC(2026, 11, 4, 3, 5, 9));
const rem = (over: Partial<Reminder> = {}): Reminder => ({
  id: ID,
  personId: PERSON,
  dueOn: "2026-12-04",
  note: null,
  kind: "call",
  assigneeId: null,
  snoozedUntil: null,
  doneAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  ...over,
});
const cr = (over: Partial<Reminder> = {}, displayName: string | null = "Asha Verma"): CalendarReminder => ({ reminder: rem(over), displayName });

test("a calendar has VERSION, PRODID and one VEVENT with UID, DTSTAMP, DTSTART;VALUE=DATE, SUMMARY and DESCRIPTION (CR2-R21.2)", () => {
  const cal = parseIcs(reminderCalendar(cr({ note: "Ask about the Diwali order, 40 boxes; bring samples" }), { today: "2026-12-04", at: AT, host: "app.example.com" }));
  assert.equal(cal.name, "VCALENDAR");
  assert.equal(prop(cal, "VERSION")?.value, "2.0");
  assert.equal(prop(cal, "PRODID")?.value, "-//ActionPotential//Reminders//EN");
  assert.equal(prop(cal, "CALSCALE")?.value, "GREGORIAN");
  assert.equal(cal.children.length, 1);
  const ev = cal.children[0] as Component;
  assert.equal(ev.name, "VEVENT");
  assert.equal(prop(ev, "UID")?.value, `${ID}@app.example.com`);
  assert.equal(prop(ev, "DTSTAMP")?.value, "20261204T030509Z");
  assert.deepEqual(prop(ev, "DTSTART"), { name: "DTSTART", params: { VALUE: "DATE" }, value: "20261204" });
  assert.deepEqual(prop(ev, "DTEND"), { name: "DTEND", params: { VALUE: "DATE" }, value: "20261205" });
  assert.equal(text(ev, "SUMMARY"), "Call Asha");
  assert.equal(text(ev, "DESCRIPTION"), "Ask about the Diwali order, 40 boxes; bring samples");
});

test("names and notes only: no surname, phone or email reaches the file (CR2-R21.2)", () => {
  const note = "Call +91 99999 01234 or 99999-01235, mail asha.verma@example.com.\nQuote ₹15,00,000 on 2026-12-12";
  const body = reminderCalendar(cr({ note, kind: "follow_up" }, "Asha Verma"), { today: "2026-12-04", at: AT, host: "app.example.com" });
  const ev = parseIcs(body).children[0] as Component;
  assert.equal(text(ev, "SUMMARY"), "Follow up with Asha");
  assert.equal(text(ev, "DESCRIPTION"), "Call [removed] or [removed], mail [removed].\nQuote ₹15,00,000 on 2026-12-12");
  assert.ok(!body.includes("Verma"));
  assert.ok(!/99999/.test(body));
  // The only "@" is the UID's.
  assert.deepEqual(body.match(/@/g), ["@"]);
  // A display name that is a number or an address gives no first name.
  for (const n of ["+91 99999 01234", "asha@example.com", "", "   ", "9876", null]) assert.equal(firstName(n), null);
  assert.equal(reminderSummary("meeting", firstName("+91 99999 01234")), "Meeting with a contact");
  assert.equal(firstName("Zoë O'Neil"), "Zoë");
  assert.equal(firstName("  राधा  शर्मा "), "राधा");
  assert.equal(firstName("Dr. Mehta"), "Dr.");
});

test("summaries per kind, and the day a reminder sits on (due, snooze, never before today)", () => {
  assert.equal(reminderSummary("call", "Asha"), "Call Asha");
  assert.equal(reminderSummary("meeting", "Asha"), "Meeting with Asha");
  assert.equal(reminderSummary("follow_up", "Asha"), "Follow up with Asha");
  assert.equal(reminderSummary("other", "Asha"), "Reminder about Asha");
  assert.equal(calendarDay(rem({ dueOn: "2026-12-06" }), "2026-12-04"), "2026-12-06");
  assert.equal(calendarDay(rem({ dueOn: "2026-12-01" }), "2026-12-04"), "2026-12-04");
  assert.equal(calendarDay(rem({ dueOn: "2026-12-04", snoozedUntil: "2026-12-07" }), "2026-12-04"), "2026-12-07");
  assert.equal(uidHost("https://actionpotential.example.com/x"), "actionpotential.example.com");
  assert.equal(uidHost("not a url"), "actionpotential.invalid");
});

test("the week file holds open reminders from today to today + 6, by day, and skips later and done ones", () => {
  const rows: CalendarReminder[] = [
    cr({ id: "0190f0aa-0000-7000-8000-000000000003", dueOn: "2026-12-10" }, "Ravi Kumar"),
    cr({ id: "0190f0aa-0000-7000-8000-000000000002", dueOn: "2026-11-30" }, "Meena Iyer"),
    cr({ id: "0190f0aa-0000-7000-8000-000000000004", dueOn: "2026-12-11" }, "Too Late"),
    cr({ id: "0190f0aa-0000-7000-8000-000000000005", dueOn: "2026-12-05", doneAt: "2026-12-04T01:00:00.000Z" }, "Done Already"),
    cr({ id: "0190f0aa-0000-7000-8000-000000000006", dueOn: "2026-12-04", snoozedUntil: "2026-12-20" }, "Snoozed Far"),
  ];
  assert.deepEqual(weekReminders(rows, "2026-12-04").map((c) => c.displayName), ["Meena Iyer", "Ravi Kumar"]);
  const cal = parseIcs(weekCalendar(rows, { today: "2026-12-04", at: AT, host: "app.example.com" }));
  assert.deepEqual(cal.children.map((e) => [text(e, "SUMMARY"), prop(e, "DTSTART")?.value]), [["Call Meena", "20261204"], ["Call Ravi", "20261210"]]);
  // An empty week is still a valid calendar.
  assert.equal(parseIcs(weekCalendar([], { today: "2026-12-04", at: AT, host: "h.example.com" })).children.length, 0);
});

test("dates: DATE, the exclusive DTEND across a month and a year, and UTC DTSTAMP", () => {
  assert.equal(icsDate("2026-12-31"), "20261231");
  assert.equal(icsNextDate("2026-12-31"), "20270101");
  assert.equal(icsNextDate("2028-02-28"), "20280229");
  assert.throws(() => icsDate("2026-02-30"), RangeError);
  assert.throws(() => icsDate("04/12/2026"), RangeError);
  assert.equal(icsUtc(new Date(Date.UTC(2026, 0, 2, 3, 4, 5))), "20260102T030405Z");
});

test("escaping: backslash, semicolon, comma and every kind of line break; control characters dropped", () => {
  assert.equal(escapeText("a\\b;c,d\ne\r\nf\rg"), "a\\\\b\\;c\\,d\\ne\\nf\\ng");
  assert.equal(escapeText("tab\there\u0007bell"), "tab\there" + "bell");
  assert.equal(unescapeText(escapeText("x;y,z\\w\nv")), "x;y,z\\w\nv");
});

test("folding: 75 octets per line, continuation lines start with one space, multi-byte characters never split", () => {
  const ascii = "SUMMARY:" + "a".repeat(200);
  const folded = foldLine(ascii).split("\r\n");
  assert.ok(folded.length > 2);
  assert.equal(Buffer.byteLength(folded[0] as string), 75);
  for (const l of folded.slice(1)) assert.ok(l.startsWith(" ") && Buffer.byteLength(l) <= 75);
  assert.equal(folded.map((l, i) => (i === 0 ? l : l.slice(1))).join(""), ascii);
  // "₹" is 3 octets, "🙂" 4: a line ends before a character that would cross 75.
  const wide = "DESCRIPTION:" + "₹🙂".repeat(40);
  for (const l of foldLine(wide).split("\r\n")) {
    assert.ok(Buffer.byteLength(l) <= 75);
    assert.equal(Buffer.from(l).toString("utf8"), l);
  }
  assert.equal(foldLine("SHORT:x"), "SHORT:x");
});

test("property: any summary and note round-trip through write and parse, within the line rules (seeded, 300 runs)", () => {
  const rnd = mulberry32(seed);
  const alphabet = ["a", "Z", " ", ";", ",", "\\", "\n", "\r\n", ":", "₹", "é", "ॐ", "🙂", "\t", "\"", "'", "x", "1"];
  const pick = (n: number) => Array.from({ length: n }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join("");
  for (let run = 0; run < 300; run++) {
    const summary = pick(Math.floor(rnd() * 120));
    const description = pick(Math.floor(rnd() * 400));
    const body = writeCalendar([{ uid: `${ID}@h.example.com`, dtstamp: AT, date: "2026-12-04", summary, description }]);
    let cal: Component;
    try {
      cal = parseIcs(body);
    } catch (e) {
      assert.fail(`seed ${seed} run ${run}: ${(e as Error).message}`);
    }
    const ev = cal.children[0] as Component;
    const norm = (s: string) => s.replace(/\r\n|\r/g, "\n");
    assert.equal(text(ev, "SUMMARY"), norm(summary), `seed ${seed} run ${run}`);
    if (description === "") assert.equal(prop(ev, "DESCRIPTION"), undefined);
    else assert.equal(text(ev, "DESCRIPTION"), norm(description), `seed ${seed} run ${run}`);
  }
});

test("property: a scrubbed note keeps no run of 7 or more digits and no email (seeded, 300 runs)", () => {
  const rnd = mulberry32(seed ^ 0x5eed);
  const digits = () => Array.from({ length: 7 + Math.floor(rnd() * 6) }, () => String(Math.floor(rnd() * 10))).join("");
  const seps = [" ", "-", ".", "(", ")", ""];
  for (let run = 0; run < 300; run++) {
    const d = digits();
    const phone = (rnd() < 0.5 ? "+" : "") + [...d].map((c, i) => (i > 0 && rnd() < 0.3 ? (seps[Math.floor(rnd() * seps.length)] as string) : "") + c).join("");
    const email = `p${run}.x@example.com`;
    const note = `Ring ${phone} today; or write to ${email}. Price ₹1,20,000`;
    const out = scrubNote(note) ?? "";
    // A run that happens to be a real calendar date is kept on purpose (isCalendarDate); every other run is removed.
    const kept = out.replace(/₹1,20,000/, "").match(/\d[\d\s().-]{5,}\d/g) ?? [];
    assert.ok(kept.every((k) => isCalendarDate(k.trim())), `seed ${seed} run ${run}: ${out}`);
    assert.ok(!out.includes("@"), `seed ${seed} run ${run}: ${out}`);
    assert.ok(out.includes("₹1,20,000"));
  }
  assert.equal(scrubNote("   "), null);
  assert.equal(scrubNote(null), null);
});

test("reminderEvent uses the reminder id for the UID, so the same reminder keeps its UID across files", () => {
  const a = reminderEvent(cr(), { today: "2026-12-04", at: AT, host: "app.example.com" });
  const b = reminderEvent(cr({ note: "changed" }), { today: "2026-12-05", at: new Date(AT.getTime() + 86_400_000), host: "app.example.com" });
  assert.equal(a.uid, b.uid);
});

test("scrubNote keeps real dates and removes numbers that only look like one (the CI seed 4253422800 case)", () => {
  assert.equal(scrubNote("Ring 77.99-805 today"), "Ring [removed] today");
  assert.equal(scrubNote("Ring 12.40.2026 today"), "Ring [removed] today", "no month 40");
  assert.equal(scrubNote("Ring 12-12.2026 today"), "Ring [removed] today", "two different separators");
  assert.equal(scrubNote("Ring 2026-13-01 today"), "Ring [removed] today", "no month 13");
  assert.equal(scrubNote("Ring 3647-8-19 today"), "Ring [removed] today", "no year 3647");
  assert.equal(scrubNote("Ring 4.01.2418 today"), "Ring [removed] today", "no year 2418");
  for (const date of ["2026-12-12", "12.12.2026", "04-12-2026", "12-31-2026"]) assert.equal(scrubNote(`Visit on ${date}`), `Visit on ${date}`, date);
});
