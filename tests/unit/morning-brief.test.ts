// The opt-in morning brief (CR-02 W2-D4; CR2-R21.3, CR2-R21.4; decision D3 = A): the message (counts and first names only, in
// Slack, Discord or Zapier form), the sealed webhook URL, the local-time rule, the Scheduler check and send jobs over a fake
// store and a fake delivery (at most once a day, nothing when off, a failed delivery logged by host and outcome and the job
// still finishing), and the settings page's view and save action (owner only, the URL vetted, sealed and never shown back).
// The SSRF guard is tests/unit/brief-ssrf-property.test.ts (CR2-P12); the Postgres side is tests/unit/morning-brief-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BRIEF_NAME_LIMIT,
  BriefSecretError,
  briefBody,
  briefDue,
  briefNames,
  briefText,
  localClock,
  morningBriefCheck,
  morningBriefHandlers,
  MORNING_BRIEF_CHECK_QUEUE,
  MORNING_BRIEF_SEND_QUEUE,
  openWebhookUrl,
  sealWebhookUrl,
  type BriefCounts,
  type BriefJobStore,
  type BriefSetting,
} from "../../src/modules/scheduler-jobs/brief.ts";
import { callHandler, runJob, type ClaimedJob } from "../../src/platform/jobs/index.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { BRIEF_DONE_WORDS, BRIEF_ERROR_WORDS, briefLocation, briefNotice, briefSaveAction, briefSettingsView } from "../../src/views/today-brief.ts";
import { vetWebhookUrl } from "../../src/modules/scheduler-jobs/ssrf.ts";
import { schedulerJobSchedules } from "../../src/modules/scheduler-jobs/index.ts";

const MASTER = ["test", "master", "key", "not", "a", "secret", "0123456789"].join("-");
const WS = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const URL_TEXT = "https://hooks.example.com/services/T0/B0/" + ["abc", "def"].join("");

const counts = (over: Partial<BriefCounts> = {}): BriefCounts => ({
  day: "2026-12-04",
  remindersDue: 3,
  overdue: 1,
  draftsWaiting: 2,
  names: ["Asha Verma", "Ravi Kumar", "+91 99999 01234", "Asha Mehta", "meena@example.com"],
  ...over,
});

test("the brief text: counts, then first names only, plain words (CR2-R21.3)", () => {
  const t = briefText(counts());
  assert.equal(
    t,
    "Morning brief for 4 Dec 2026. 3 reminders are due, 1 of them overdue. 2 drafts are waiting for your approval. Reminders for Asha and Ravi. Open ActionPotential to work through them. Nothing was sent to your contacts.",
  );
  assert.ok(!/Verma|Kumar|Mehta|99999|@|!/.test(t));
  assert.equal(
    briefText(counts({ remindersDue: 1, overdue: 0, draftsWaiting: 1, names: ["Zoë"] })),
    "Morning brief for 4 Dec 2026. 1 reminder is due today. 1 draft is waiting for your approval. Reminders for Zoë. Open ActionPotential to work through them. Nothing was sent to your contacts.",
  );
  assert.match(briefText(counts({ remindersDue: 0, overdue: 0, draftsWaiting: 0, names: [] })), /No reminders are due today\. No drafts are waiting for your approval\. Open/);
  const many = briefNames(Array.from({ length: 14 }, (_, i) => `Name${String.fromCharCode(65 + i)} Surname`));
  assert.equal(many.shown.length, BRIEF_NAME_LIMIT);
  assert.equal(many.more, 4);
  assert.match(briefText(counts({ names: Array.from({ length: 12 }, (_, i) => `P${String.fromCharCode(97 + i)}`) })), /Pi, Pj and 2 more\./);
});

test("the body per format: Slack { text } escaped, Discord { content } with no mentions, Zapier plain JSON with the counts", () => {
  const slack = JSON.parse(briefBody("slack", counts({ names: ["A&B"] })));
  assert.deepEqual(Object.keys(slack), ["text"]);
  const discord = JSON.parse(briefBody("discord", counts()));
  assert.deepEqual(Object.keys(discord).sort(), ["allowed_mentions", "content"]);
  assert.deepEqual(discord.allowed_mentions, { parse: [] });
  assert.ok(discord.content.length <= 2000);
  const zap = JSON.parse(briefBody("zapier", counts()));
  assert.deepEqual(zap, {
    date: "2026-12-04",
    reminders_due: 3,
    overdue: 1,
    drafts_waiting: 2,
    first_names: ["Asha", "Ravi"],
    more_names: 0,
    text: briefText(counts()),
  });
  assert.equal(JSON.parse(briefBody("slack", counts({ names: [] }))).text, briefText(counts({ names: [] })));
  for (const f of ["slack", "discord", "zapier"] as const) assert.ok(!/99999|@example|Verma/.test(briefBody(f, counts())));
});

test("the webhook URL is sealed per workspace: a fresh box each time, opens only with the same key and workspace", () => {
  const a = sealWebhookUrl(MASTER, WS, URL_TEXT);
  const b = sealWebhookUrl(MASTER, WS, URL_TEXT);
  assert.notEqual(a, b);
  assert.match(a, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.ok(!a.includes("hooks") && !a.includes("services"));
  assert.equal(openWebhookUrl(MASTER, WS, a), URL_TEXT);
  assert.throws(() => openWebhookUrl(MASTER, OTHER, a), BriefSecretError);
  assert.throws(() => openWebhookUrl(`${MASTER}x`, WS, a), BriefSecretError);
  const parts = a.split(".");
  const flipped = [parts[0], parts[1], parts[2], (parts[3] as string).slice(0, -2) + ((parts[3] as string).endsWith("A") ? "BA" : "AA")].join(".");
  assert.throws(() => openWebhookUrl(MASTER, WS, flipped), BriefSecretError);
  assert.throws(() => openWebhookUrl(MASTER, WS, "v2.a.b.c"), BriefSecretError);
  // The error never carries the URL.
  try {
    openWebhookUrl(MASTER, OTHER, a);
  } catch (e) {
    assert.ok(!(e as Error).message.includes("hooks"));
  }
});

test("local time: the workspace's zone and the hour after the chosen time, once per quarter-hour check", () => {
  // 03:05 UTC is 08:35 in Asia/Kolkata.
  const at = new Date(Date.UTC(2026, 11, 4, 3, 5));
  assert.deepEqual(localClock(at, "Asia/Kolkata"), { day: "2026-12-04", minutes: 8 * 60 + 35 });
  assert.deepEqual(localClock(at, "Not/AZone"), { day: "2026-12-04", minutes: 8 * 60 + 35 });
  assert.deepEqual(localClock(new Date(Date.UTC(2026, 11, 4, 20, 0)), "Asia/Kolkata"), { day: "2026-12-05", minutes: 90 });
  assert.equal(briefDue(8 * 60 + 30, "08:30"), true);
  assert.equal(briefDue(9 * 60 + 29, "08:30"), true);
  assert.equal(briefDue(9 * 60 + 30, "08:30"), false);
  assert.equal(briefDue(8 * 60 + 29, "08:30"), false);
  assert.equal(briefDue(23 * 60 + 59, "23:30"), true);
  assert.equal(briefDue(10, "23:30"), false);
  assert.equal(briefDue(0, "bad"), false);
  assert.equal(morningBriefCheck.queue, MORNING_BRIEF_CHECK_QUEUE);
  assert.equal(morningBriefCheck.keyFor(new Date(Date.UTC(2026, 11, 4, 3, 14, 59))), "slot:2026-12-04T03:00");
  assert.equal(morningBriefCheck.keyFor(new Date(Date.UTC(2026, 11, 4, 3, 15))), "slot:2026-12-04T03:15");
  assert.equal(morningBriefCheck.keyFor(new Date(Date.UTC(2026, 11, 4, 23, 59))), "slot:2026-12-04T23:45");
  // Kept out of the Worker's schedules until the composition registers the handlers (request to Z0).
  assert.ok(!schedulerJobSchedules.some((s) => s.queue === MORNING_BRIEF_CHECK_QUEUE));
});

// ─── The jobs over a fake store ───

function fakeStore(setting: (BriefSetting & { timeZone: string; clockOffsetDays: number }) | null) {
  const enqueued = new Set<string>();
  const store: BriefJobStore = {
    setting: async () => setting,
    enqueueSend: async (_ws, day) => {
      if (enqueued.has(day)) return false;
      enqueued.add(day);
      return true;
    },
    counts: async () => ({ remindersDue: 2, overdue: 0, draftsWaiting: 1, names: ["Asha Verma", "Ravi Kumar"] }),
  };
  return { store, enqueued };
}

const job = (queue: string, payload: Record<string, unknown> = {}): ClaimedJob => ({ id: "j1", workspaceId: WS, queue, payload, idempotencyKey: "k", attempts: 1, leaseToken: "t" });
const tx = {} as TxClient;
const on = (over: Partial<BriefSetting & { timeZone: string; clockOffsetDays: number }> = {}) => ({
  enabled: true,
  format: "slack" as const,
  localTime: "08:30",
  urlBox: sealWebhookUrl(MASTER, WS, URL_TEXT),
  host: "hooks.example.com",
  timeZone: "Asia/Kolkata",
  clockOffsetDays: 0,
  ...over,
});

test("the check job enqueues the day's send once, inside the hour after the chosen time, and nothing when off", async () => {
  const at = (h: number, m: number) => () => new Date(Date.UTC(2026, 11, 4, h, m));
  {
    const { store, enqueued } = fakeStore(on());
    const h = morningBriefHandlers({ masterKey: MASTER, storeFor: () => store, system: at(3, 0) });
    await callHandler(h[MORNING_BRIEF_CHECK_QUEUE], job(MORNING_BRIEF_CHECK_QUEUE), tx);
    assert.deepEqual([...enqueued], ["2026-12-04"]); // 08:30 in Kolkata
    await callHandler(h[MORNING_BRIEF_CHECK_QUEUE], job(MORNING_BRIEF_CHECK_QUEUE), tx);
    assert.equal(enqueued.size, 1);
  }
  for (const [label, setting, system] of [
    ["before the time", on(), at(2, 59)],
    ["an hour after", on(), at(4, 0)],
    ["off", on({ enabled: false }), at(3, 0)],
    ["no webhook", on({ urlBox: null, host: null }), at(3, 0)],
    ["no row", null, at(3, 0)],
  ] as const) {
    const { store, enqueued } = fakeStore(setting);
    await callHandler(morningBriefHandlers({ masterKey: MASTER, storeFor: () => store, system })[MORNING_BRIEF_CHECK_QUEUE], job(MORNING_BRIEF_CHECK_QUEUE), tx);
    assert.equal(enqueued.size, 0, label);
  }
  // A demo copy's clock offset moves the day.
  const { store, enqueued } = fakeStore(on({ clockOffsetDays: 14 }));
  await callHandler(morningBriefHandlers({ masterKey: MASTER, storeFor: () => store, system: at(3, 0) })[MORNING_BRIEF_CHECK_QUEUE], job(MORNING_BRIEF_CHECK_QUEUE), tx);
  assert.deepEqual([...enqueued], ["2026-12-18"]);
});

test("the send job posts the brief in the chosen format to the opened URL, and logs host and outcome only", async () => {
  const sent: { url: string; body: string }[] = [];
  const logs: { level: string; msg: string; fields: Record<string, unknown> }[] = [];
  const { store } = fakeStore(on({ format: "discord" }));
  const h = morningBriefHandlers({
    masterKey: MASTER,
    storeFor: () => store,
    log: (level, msg, fields) => logs.push({ level, msg, fields }),
    deliver: async (url, body, deps) => {
      sent.push({ url, body });
      deps.onAttempt?.({ host: "hooks.example.com", attempt: 1, outcome: "status_503" });
      return { ok: true, attempts: 2 };
    },
  });
  await callHandler(h[MORNING_BRIEF_SEND_QUEUE], job(MORNING_BRIEF_SEND_QUEUE, { day: "2026-12-04" }), tx);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.url, URL_TEXT);
  assert.deepEqual(JSON.parse(sent[0]?.body ?? "{}").content, briefText({ day: "2026-12-04", remindersDue: 2, overdue: 0, draftsWaiting: 1, names: ["Asha Verma", "Ravi Kumar"] }));
  assert.deepEqual(
    logs.map((l) => [l.level, l.msg, l.fields.outcome]),
    [
      ["warn", "morning brief attempt failed", "status_503"],
      ["info", "morning brief delivered", "delivered"],
    ],
  );
  for (const l of logs) assert.ok(!JSON.stringify(l).includes("services"), "never the URL path");
});

test("the send job: nothing when the brief was turned off; a failed delivery or an unreadable box is logged and the job finishes", async () => {
  let calls = 0;
  const deliver = async () => {
    calls++;
    return { ok: false as const, attempts: 3, outcome: "timeout" as const };
  };
  await callHandler(morningBriefHandlers({ masterKey: MASTER, storeFor: () => fakeStore(on({ enabled: false })).store, deliver })[MORNING_BRIEF_SEND_QUEUE], job(MORNING_BRIEF_SEND_QUEUE), tx);
  assert.equal(calls, 0);
  const logs: Record<string, unknown>[] = [];
  await callHandler(morningBriefHandlers({ masterKey: MASTER, storeFor: () => fakeStore(on()).store, deliver, log: (_l, _m, f) => logs.push(f) })[MORNING_BRIEF_SEND_QUEUE], job(MORNING_BRIEF_SEND_QUEUE), tx);
  assert.equal(calls, 1);
  assert.deepEqual(logs.at(-1), { workspace_id: WS, host: "hooks.example.com", attempts: 3, outcome: "timeout" });
  const logs2: Record<string, unknown>[] = [];
  await callHandler(
    morningBriefHandlers({ masterKey: MASTER, storeFor: () => fakeStore(on({ urlBox: sealWebhookUrl(MASTER, OTHER, URL_TEXT) })).store, deliver, log: (_l, _m, f) => logs2.push(f) })[MORNING_BRIEF_SEND_QUEUE],
    job(MORNING_BRIEF_SEND_QUEUE),
    tx,
  );
  assert.equal(calls, 1);
  assert.equal(logs2[0]?.outcome, "sealed_url_unreadable");
});

// ─── The settings view and its route action ───

test("the settings view shows the host only, never the URL, and plain words for on and off", () => {
  const box = sealWebhookUrl(MASTER, WS, URL_TEXT);
  const v = briefSettingsView({ enabled: true, format: "zapier", localTime: "07:45", urlBox: box, host: "hooks.example.com", timeZone: "Asia/Kolkata" });
  assert.equal(v.webhookWords, "Posting to hooks.example.com");
  assert.equal(v.status, "On: a Zapier message at 07:45 (Asia/Kolkata time), within 15 minutes.");
  assert.ok(!JSON.stringify(v).includes("services") && !JSON.stringify(v).includes(box));
  const off = briefSettingsView(null);
  assert.equal(off.status, "Off. Nothing is posted.");
  assert.equal(off.webhookWords, "No webhook saved yet");
  assert.equal(off.time, "08:30");
  assert.equal(off.format, "slack");
  assert.match(v.contents, /never includes a phone number, an email, a note or a deal/);
  assert.deepEqual(briefNotice({ brief: "saved_on" }), { kind: "status", text: BRIEF_DONE_WORDS.saved_on });
  assert.deepEqual(briefNotice({ brief_error: "blocked_address" }), { kind: "alert", text: BRIEF_ERROR_WORDS.blocked_address });
  assert.equal(briefNotice({ brief_error: "<script>" }), null);
  for (const w of [...Object.values(BRIEF_DONE_WORDS), ...Object.values(BRIEF_ERROR_WORDS)]) assert.ok(!w.includes("!"), w);
});

function form(fields: Record<string, string>) {
  return { get: (k: string) => (Object.hasOwn(fields, k) ? fields[k] : null) };
}

const publicLookup = async () => [{ address: "13.235.0.10", family: 4 }];

test("save: owner only; a new URL is vetted and sealed; an empty URL keeps the saved one; on needs a webhook; remove clears it", async () => {
  let saved: BriefSetting | null = null;
  const base = (current: BriefSetting | null, role: "owner" | "staff" = "owner") => ({
    role,
    current: async () => current,
    vet: (u: string) => vetWebhookUrl(u, publicLookup),
    seal: (u: string) => sealWebhookUrl(MASTER, WS, u),
    save: async (n: BriefSetting) => {
      saved = n;
    },
  });
  assert.equal(await briefSaveAction(form({ enabled: "on", url: URL_TEXT, format: "slack", time: "08:30" }), base(null, "staff")), briefLocation({ error: "owner_only" }));
  assert.equal(saved, null);

  assert.equal(await briefSaveAction(form({ enabled: "on", url: URL_TEXT, format: "slack", time: "08:30" }), base(null)), "/admin?tab=integrations&brief=saved_on#morning-brief");
  const first = saved as unknown as BriefSetting;
  assert.equal(first.enabled, true);
  assert.equal(first.host, "hooks.example.com");
  assert.equal(openWebhookUrl(MASTER, WS, first.urlBox ?? ""), URL_TEXT);
  assert.ok(!JSON.stringify(first).includes("services"));

  saved = null;
  assert.equal(await briefSaveAction(form({ url: "", format: "discord", time: "07:00" }), base(first)), briefLocation({ done: "saved_off" }));
  assert.deepEqual(saved, { enabled: false, format: "discord", localTime: "07:00", urlBox: first.urlBox, host: "hooks.example.com" });

  for (const [fields, code] of [
    [{ enabled: "on", url: "", format: "slack", time: "08:30" }, "url_needed"],
    [{ enabled: "on", url: "http://hooks.example.com/x", format: "slack", time: "08:30" }, "not_https"],
    [{ enabled: "on", url: "https://10.0.0.1/x", format: "slack", time: "08:30" }, "blocked_address"],
    [{ enabled: "on", url: "https://localhost/x", format: "slack", time: "08:30" }, "private_name"],
    [{ enabled: "on", url: URL_TEXT, format: "teams", time: "08:30" }, "bad_format"],
    [{ enabled: "on", url: URL_TEXT, format: "slack", time: "8.30" }, "bad_time"],
  ] as const) {
    saved = null;
    assert.equal(await briefSaveAction(form(fields), base(null)), briefLocation({ error: code }), code);
    assert.equal(saved, null, code);
  }
  // A name that resolves to a private address is refused at save time too.
  saved = null;
  const rebinding = { ...base(null), vet: (u: string) => vetWebhookUrl(u, async () => [{ address: "192.168.1.10", family: 4 }]) };
  assert.equal(await briefSaveAction(form({ enabled: "on", url: URL_TEXT, format: "slack", time: "08:30" }), rebinding), briefLocation({ error: "blocked_address" }));
  assert.equal(saved, null);

  assert.equal(await briefSaveAction(form({ remove: "1" }), base(first)), briefLocation({ done: "removed" }));
  assert.deepEqual(saved, { enabled: false, format: "slack", localTime: "08:30", urlBox: null, host: null });

  const failing = { ...base(null), save: async () => { throw new Error(`db down ${URL_TEXT}`); }, onFailure: (e: unknown) => assert.ok(e instanceof Error) };
  assert.equal(await briefSaveAction(form({ enabled: "on", url: URL_TEXT, format: "slack", time: "08:30" }), failing), briefLocation({ error: "failed" }));
});

test("CR2-P9 (W3-L1): the send job delivers with no transaction open, and a retry after a delivery posts nothing again", async () => {
  let open = 0;
  const openAtDelivery: number[] = [];
  const jobSteps: Record<string, unknown> = {};
  // A client like the Worker's: runJob's transactions are counted, and the job row keeps the step results.
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql === "BEGIN") open++;
      if (sql === "COMMIT" || sql === "ROLLBACK") open--;
      if (sql.startsWith("SELECT steps FROM jobs")) return { rows: [{ steps: JSON.parse(JSON.stringify(jobSteps)) }] };
      if (sql.startsWith("UPDATE jobs SET steps")) {
        jobSteps[String(params[1])] = JSON.parse(String(params[2]));
        return { rows: [{ id: "j" }] };
      }
      if (sql.startsWith("UPDATE jobs SET status")) return { rows: [{ id: "j" }] };
      return { rows: [] };
    },
  };
  const { store } = fakeStore(on());
  const handlers = morningBriefHandlers({
    masterKey: MASTER,
    storeFor: () => store,
    deliver: async () => {
      openAtDelivery.push(open);
      return { ok: true, attempts: 1 };
    },
  });
  const deps = { handlers, now: () => new Date("2026-12-04T03:00:00Z") };
  assert.equal(await runJob(client, job(MORNING_BRIEF_SEND_QUEUE, { day: "2026-12-04" }), deps), "done");
  // The same job again (as after a lost outcome): the stored delivery is reused.
  assert.equal(await runJob(client, job(MORNING_BRIEF_SEND_QUEUE, { day: "2026-12-04" }), deps), "done");
  assert.deepEqual(openAtDelivery, [0], "one delivery, with no transaction open");
});
