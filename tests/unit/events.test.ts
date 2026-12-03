// Task 15.1: Events, the booth address and the poster. AC-R2.1a, AC-R14.5, AC-R30 (fixed error text on /events/new).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boothUrl,
  createEventAction,
  eventDetailView,
  eventsListView,
  eventToken,
  EVENT_ERRORS,
  EVENT_KINDS,
  eventErrorText,
  newEventView,
  noticeFor,
  parseEvent,
  STANDARD_NOTICE,
  asksAge,
  COLLEGE_FAIR_TEMPLATE,
  validDate,
  visitorQrFor,
  OFFLINE_CAPTURE_PAGES,
  type EventRow,
  type EventStore,
  type NewEvent,
} from "../../src/views/events.ts";
import { GRIEVANCE_REQUIRED, type WorkspaceSettings } from "../../src/views/settings.ts";
import { createPgEventStore } from "../../src/views/events-store.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { PAGE_REFUSAL } from "../../src/platform/auth/roles.ts";
import { readQr } from "./qr-decode.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const ID = "77777777-7777-4777-8777-777777777777";
const KEY = "test-master-key-not-a-secret";
const settings: WorkspaceSettings = { name: "Acme", grievanceContact: "help@acme.example", consentNoticeDefault: null, stallWindowDays: 45, timezone: "Asia/Kolkata" };
const owner = { workspaceId: WS, role: "owner" as const, userId: "u1" };
const good = { name: "Expo", kind: "trade_show", venue: "Hall 3", startsOn: "2026-03-14", endsOn: "2026-03-15" };

function fakeStore() {
  const created: { ws: string; actor: string; event: NewEvent }[] = [];
  const store: EventStore = {
    list: async () => [],
    get: async () => null,
    create: async (ws, actor, event) => void created.push({ ws, actor, event }),
  };
  return { store, created };
}

// AC-R2.1b ended when the age rule shipped (CR-01 task 44.1, AC-R2.3): college_fair is a kind now, on purpose.
test("the college fair kind is offered now that the age rule ships, and other kinds are still refused (AC-R2.3, CR1-R46.1)", () => {
  assert.deepEqual([...EVENT_KINDS], ["trade_show", "corporate", "institutional", "college_fair", "other"]);
  const fair = parseEvent({ ...good, kind: "college_fair" });
  assert.ok(fair.ok && fair.value.kind === "college_fair");
  assert.equal(parseEvent({ ...good, kind: "school_fair" }).ok, false);
  assert.deepEqual(newEventView("owner", settings).kinds.map((k) => k.value), [...EVENT_KINDS]);
  assert.match(newEventView("owner", settings).kinds.find((k) => k.value === "college_fair")?.label ?? "", /18 or older/);
});

test("the college fair template: its notice adds the under-18 sentence, with its own version (AC-R2.4b)", async () => {
  const plain = noticeFor(settings);
  const fair = noticeFor(settings, "college_fair");
  assert.equal(fair.text, `${STANDARD_NOTICE} ${COLLEGE_FAIR_TEMPLATE.noticeAddition}`);
  assert.notEqual(fair.version, plain.version);
  assert.deepEqual(noticeFor(settings, "trade_show"), plain);
  assert.deepEqual([...COLLEGE_FAIR_TEMPLATE.purposes], ["follow_up", "admissions_updates"]);
  assert.match(newEventView("owner", settings).collegeFairNote, /Are you 18 or older\?/);
  // createEventAction stores the template's notice with a college fair.
  const { store, created } = fakeStore();
  const r = await createEventAction({ store, settings: { get: async () => settings }, masterKey: KEY, newId: () => ID }, owner, { ...good, kind: "college_fair" });
  assert.ok(r.ok);
  assert.deepEqual([created[0]?.event.kind, created[0]?.event.noticeText, created[0]?.event.noticeVersion], ["college_fair", fair.text, fair.version]);
  assert.ok(asksAge("college_fair") && !asksAge("institutional"));
});

test("parseEvent validates name, kind, venue and dates (AC-R2.1a)", () => {
  assert.equal(parseEvent({ ...good, name: " " }).ok, false);
  assert.equal(parseEvent({ ...good, name: "x".repeat(121) }).ok, false);
  assert.equal(parseEvent({ ...good, venue: "x".repeat(201) }).ok, false);
  assert.equal(parseEvent({ ...good, startsOn: "2026-02-30" }).ok, false);
  assert.equal(parseEvent({ ...good, startsOn: "14/03/2026" }).ok, false);
  assert.equal(parseEvent({ ...good, startsOn: "2026-03-16" }).ok, false, "end before start");
  const ok = parseEvent({ name: " Expo ", kind: "other" });
  assert.ok(ok.ok);
  if (ok.ok) assert.deepEqual(ok.value, { name: "Expo", kind: "other", venue: null, startsOn: null, endsOn: null });
  assert.ok(validDate("2028-02-29"));
  assert.ok(!validDate("2027-02-29"));
});

test("the notice is the Workspace text or the standard text, and its version names the exact words", () => {
  const std = noticeFor({ consentNoticeDefault: null });
  assert.equal(std.text, STANDARD_NOTICE);
  const own = noticeFor({ consentNoticeDefault: "  Our own words.  " });
  assert.equal(own.text, "Our own words.");
  assert.notEqual(own.version, std.version);
  assert.equal(noticeFor({ consentNoticeDefault: "Our own words." }).version, own.version);
  assert.match(std.version, /^n1-[0-9a-f]{12}$/);
});

test("the event token is stable, depends on the event and the key, is 128 bits, and its hash matches", () => {
  const a = eventToken(KEY, WS, ID);
  assert.equal(a.token, eventToken(KEY, WS, ID).token);
  assert.notEqual(a.token, eventToken(KEY, WS, "88888888-8888-4888-8888-888888888888").token);
  assert.notEqual(a.token, eventToken("another-key-another-key-another-key", WS, ID).token);
  assert.equal(Buffer.from(a.token, "base64url").length, 16);
  assert.deepEqual(a.hash, hashToken(a.token));
  assert.equal(boothUrl("https://app.example/", a.token), `https://app.example/c/e/${a.token}`);
});

test("creating an event stores it with the notice version and the token hash (AC-R2.2a)", async () => {
  const { store, created } = fakeStore();
  const r = await createEventAction({ store, settings: { get: async () => settings }, masterKey: KEY, newId: () => ID }, owner, good);
  assert.equal(r.ok, true);
  assert.equal(r.location, `/events/${ID}`);
  assert.equal(created.length, 1);
  const e = created[0].event;
  assert.equal(created[0].actor, "u1");
  assert.equal(e.noticeText, STANDARD_NOTICE);
  assert.deepEqual(e.tokenHash, eventToken(KEY, WS, ID).hash);
  assert.equal(e.kind, "trade_show");
});

test("creation is refused for staff, for bad input and until a grievance contact is set (AC-R14.2, AC-R14.5)", async () => {
  const { store, created } = fakeStore();
  const deps = { store, settings: { get: async () => settings }, masterKey: KEY };
  const staff = await createEventAction(deps, { ...owner, role: "staff" }, good);
  assert.equal(staff.ok, false);
  assert.equal(staff.message, PAGE_REFUSAL);
  const bad = await createEventAction(deps, owner, { ...good, name: "" });
  assert.equal(bad.ok, false);
  assert.match(bad.location, /^\/events\/new\?error=/);
  const none = await createEventAction({ ...deps, settings: { get: async () => ({ ...settings, grievanceContact: null }) } }, owner, good);
  assert.equal(none.ok, false);
  assert.equal(none.location, "/admin?tab=workspace");
  assert.equal(none.message, GRIEVANCE_REQUIRED);
  const missing = await createEventAction({ ...deps, settings: { get: async () => null } }, owner, good);
  assert.equal(missing.ok, false);
  assert.equal(created.length, 0);
});

test("the new-event page is owner only and blocked without a grievance contact", () => {
  assert.throws(() => newEventView("staff", settings), (e: Error) => e.message === PAGE_REFUSAL);
  assert.equal(newEventView("owner", settings).blocked, null);
  assert.deepEqual(newEventView("owner", { ...settings, grievanceContact: null }).blocked, { reason: GRIEVANCE_REQUIRED, href: "/admin?tab=workspace" });
  assert.equal(newEventView("owner", { ...settings, consentNoticeDefault: "Words." }).noticePreview, "Words.");
});

const row: EventRow = { id: ID, name: "Expo", kind: "institutional", venue: "Hall 3", startsOn: "2026-03-14", endsOn: "2026-03-15", noticeText: "Notice words.", noticeVersion: "n1-x", createdAt: "2026-03-01T00:00:00.000Z" };

test("the events list shows each event, an empty state, and the create button to the owner only (AC-R2.6)", () => {
  const empty = eventsListView("owner", [], settings);
  assert.equal(empty.state, "empty");
  assert.equal(empty.canCreate, true);
  const v = eventsListView("staff", [row], { grievanceContact: null });
  assert.equal(v.state, "ready");
  assert.equal(v.canCreate, false);
  assert.deepEqual(v.items[0], { id: ID, name: "Expo", kindLabel: "School or college event", when: "2026-03-14 to 2026-03-15", href: `/events/${ID}`, captureHref: `/capture/${ID}` });
  // CR2-R12.2: the list links into Expo Mode and names the capture pages the service worker keeps, at most 20, newest first.
  assert.deepEqual(v.offlinePaths, [`/capture/${ID}`]);
  const many = eventsListView("owner", Array.from({ length: 25 }, (_, n) => ({ ...row, id: `${String(n).padStart(8, "0")}-7777-4777-8777-777777777777` })), settings);
  assert.equal(many.offlinePaths.length, OFFLINE_CAPTURE_PAGES);
  assert.equal(many.offlinePaths[0], "/capture/00000000-7777-4777-8777-777777777777");
  assert.equal(v.needsGrievance, GRIEVANCE_REQUIRED);
});

test("CR2-R12.1: the visitor QR Expo Mode shows is the event's own booth address and code, the poster's", () => {
  const qr = visitorQrFor("https://app.example/", KEY, WS, ID);
  const poster = eventDetailView(row, settings, "https://app.example", KEY, WS).poster;
  assert.ok(qr && poster.qrImage);
  assert.equal(qr.url, poster.url);
  assert.deepEqual([qr.size, qr.path], [poster.qrImage.size, poster.qrImage.path]);
  assert.equal(readQr(poster.qrImage.modules).text, qr.url, "the same code, which decodes to the booth address");
});

test("the poster carries the booth address, the notice in words and the grievance contact (AC-R2.2b)", () => {
  const v = eventDetailView(row, settings, "https://app.example", KEY, WS);
  assert.equal(v.poster.url, boothUrl("https://app.example", eventToken(KEY, WS, ID).token));
  assert.equal(v.poster.noticeText, "Notice words.");
  assert.match(v.poster.grievanceLine, /help@acme\.example/);
  assert.ok(v.poster.qrImage, "the poster draws the Booth_QR");
  assert.equal(readQr(v.poster.qrImage.modules).text, v.poster.url, "the QR decodes back to the printed booth address");
  assert.equal(v.poster.legal, "Not legal advice.");
  assert.match(eventDetailView(row, { ...settings, grievanceContact: null }, "https://app.example", KEY, WS).poster.grievanceLine, /ask the staff/);
});

test("the Postgres store writes the event, its visitor_form token and an audit row in one workspace transaction", async () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return { rows: sql.includes("clock_offset_days") ? [{ clock_offset_days: 0 }] : [] };
    },
  };
  const store = createPgEventStore(client);
  const hash = eventToken(KEY, WS, ID).hash;
  await store.create(WS, "u1", { id: ID, name: "Expo", kind: "other", venue: null, startsOn: null, endsOn: null, noticeText: "N", noticeVersion: "n1-x", tokenHash: hash });
  const sqls = calls.map((c) => c.sql);
  assert.equal(sqls[0], "BEGIN");
  assert.ok(sqls.some((s) => s.startsWith("INSERT INTO events")));
  const tok = calls.find((c) => c.sql.includes("INSERT INTO public_tokens"))!;
  assert.match(tok.sql, /'visitor_form'/);
  assert.deepEqual(tok.params, [WS, hash, ID]);
  assert.ok(sqls.some((s) => s.startsWith("INSERT INTO audit_log")));
  assert.equal(sqls[sqls.length - 1], "COMMIT");
});

test("/events/new shows only fixed error text: the URL picks a code, it never supplies the words (AC-R30)", async () => {
  const { store } = fakeStore();
  const deps = { store, settings: { get: async () => settings }, masterKey: KEY };
  const cases: [Record<string, string>, keyof typeof EVENT_ERRORS][] = [
    [{ name: "" }, "name"],
    [{ kind: "picnic" }, "kind"],
    [{ venue: "x".repeat(201) }, "venue"],
    [{ startsOn: "2026-02-30" }, "start"],
    [{ endsOn: "15/03/2026" }, "end"],
    [{ startsOn: "2026-03-16", endsOn: "2026-03-15" }, "order"],
  ];
  for (const [change, code] of cases) {
    const r = await createEventAction(deps, owner, { ...good, ...change });
    assert.equal(r.location, `/events/new?error=${code}`, code);
    assert.equal(eventErrorText(code), EVENT_ERRORS[code]);
    assert.equal(r.message, EVENT_ERRORS[code]);
  }
  assert.equal(eventErrorText("unavailable"), "The event could not be saved right now. Try again.");
  // Text from a crafted link is never shown, and inherited names are not codes.
  for (const crafted of ["<script>alert(1)</script>", "Call 99999 01234 to claim a prize", "Enter an event name of up to 120 characters.", "constructor", "toString", "__proto__", "", undefined]) {
    assert.equal(eventErrorText(crafted), null, String(crafted));
  }
});
