// The /admin Integrations, AI usage, Data and privacy and Audit log view-models (CR-01 tasks 52.3 and 52.4): CR1-R51.2,
// CR1-R51.3, CR-U07, AC-R14.4b, AC-R33.9, AC-R12.7, AC-R40.8. Pure; no database. Includes the guard that every audit action code
// written anywhere in the code base has plain words, and that the stylesheet defines every bar step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { adminTabHref } from "../../src/views/admin-hrefs.ts";
import { ADMIN_TABS } from "../../src/views/admin.ts";
import {
  INTEGRATION_RESULTS,
  MCP_JSON_SNIPPET,
  integrationsNotice,
  integrationsResultHref,
  keysSentence,
  mcpKeyRows,
  shortKeyRowId,
} from "../../src/views/admin-integrations.ts";
import { CREATE_FAILED, CREATE_REFUSED, createKeyLabel, createKeyOutcome } from "../../src/views/mcp-key-client.ts";
import { BAR_STEPS, SIMULATED_NOTE, USAGE_DAYS, aiUsageView, barStep, purposeWords, usageWindow } from "../../src/views/admin-ai-usage.ts";
import {
  EXPORT_PICKER_LIMIT,
  adminErasureViews,
  checkpointSummary,
  erasureLocationFor,
  exportPickerView,
  exportSearch,
  privacyNotice,
  KEY_RESULTS,
  rotateKeyLocation,
  retentionRows,
} from "../../src/views/admin-privacy.ts";
import {
  ACTION_FILTERS,
  ACTION_WORDS,
  AUDIT_PAGE_SIZE,
  MAX_AUDIT_PAGE,
  actionWords,
  actorWords,
  auditTabView,
  changeSummary,
  parseAuditQuery,
  type AuditRecord,
} from "../../src/views/admin-audit.ts";
import { safeTimeZone, zonedDate, zonedDateTime } from "../../src/views/zoned-time.ts";
import { RETENTION } from "../../src/modules/consent/retention.ts";
import { MCP_KEY_PREFIX } from "../../src/modules/mcp-key/index.ts";
import { likeEscape } from "../../src/views/export-picker-store.ts";
import { AUDIT_SQL } from "../../src/views/audit-store.ts";
import { statusBadge } from "../../components/shell-model.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const KEY_ID = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

// ---------- links ----------

test("every tab these views link to is a tab of the /admin shell", () => {
  const ids = new Set<string>(ADMIN_TABS.map((t) => t.id));
  for (const tab of ["integrations", "ai", "privacy", "audit"] as const) {
    assert.ok(ids.has(tab), tab);
    assert.equal(adminTabHref(tab), `/admin?tab=${tab}`);
  }
  assert.equal(adminTabHref("audit", { action: "draft.", page: 2, from: null, to: "" }), "/admin?tab=audit&action=draft.&page=2");
});

// ---------- Integrations ----------

test("key rows show a short id, the created date, the status badge and revoke only on the active key", () => {
  const rows = mcpKeyRows(
    [
      { id: KEY_ID, createdAt: "2026-12-01T20:00:00.000Z", revokedAt: null },
      { id: "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c", createdAt: "2026-11-01T10:00:00.000Z", revokedAt: "2026-11-02T10:30:00.000Z" },
    ],
    "Asia/Kolkata",
  );
  assert.equal(rows[0].shortId, "2e3f4a5b");
  assert.equal(shortKeyRowId(KEY_ID), "2e3f4a5b");
  assert.equal(rows[0].created, "2 Dec 2026", "the date is in the workspace's time zone");
  assert.equal(rows[0].badge, "key_active");
  assert.equal(rows[0].canRevoke, true);
  assert.equal(rows[0].revoked, null);
  assert.equal(rows[1].badge, "key_revoked");
  assert.equal(rows[1].canRevoke, false);
  assert.equal(rows[1].revoked, "2 Nov 2026, 16:00");
  assert.equal(statusBadge("key_active").word, "Active");
  assert.equal(statusBadge("key_revoked").word, "Revoked");
  assert.equal(keysSentence(rows), "One active key, 1 revoked.");
  assert.equal(keysSentence([]), "No MCP key yet. Create one to connect Kiro to this workspace.");
  assert.equal(keysSentence([rows[1], rows[1]]), "No active key, 2 revoked.");
});

test("the Integrations notices are fixed words for fixed codes, and unknown codes show nothing", () => {
  assert.equal(integrationsNotice({ saved: "key-revoked" })?.kind, "status");
  assert.equal(integrationsNotice({ error: "key-not-found" })?.kind, "alert");
  assert.equal(integrationsNotice({ error: "<script>" }), null);
  assert.equal(integrationsNotice({}), null);
  assert.equal(integrationsResultHref("revoked"), "/admin?tab=integrations&saved=key-revoked");
  assert.equal(integrationsResultHref("not_found"), "/admin?tab=integrations&error=key-not-found");
  assert.equal(integrationsResultHref("unavailable"), "/admin?tab=integrations&error=key-unavailable");
  for (const r of Object.values(INTEGRATION_RESULTS)) assert.doesNotMatch(r.text, /!/);
});

test("How Kiro connects shows the server entry with the key as an environment reference, never a key", () => {
  const parsed = JSON.parse(MCP_JSON_SNIPPET) as { mcpServers: Record<string, { env: Record<string, string>; args: string[] }> };
  const entry = parsed.mcpServers["action-potential"];
  assert.equal(entry.env.MCP_KEY, "${AP_MCP_KEY}");
  assert.ok(entry.args.some((a) => a.endsWith("mcp/main.ts")));
  assert.ok(!MCP_JSON_SNIPPET.includes(MCP_KEY_PREFIX));
  const power = JSON.parse(readFileSync(join(ROOT, "power", "mcp.json"), "utf8")) as typeof parsed;
  assert.deepEqual(entry.args, power.mcpServers["action-potential"].args, "the same command as the Power");
});

test("the create island accepts only a well-formed key and shows fixed words for anything else", () => {
  const key = `${MCP_KEY_PREFIX}abcdefghijklmnopqrstuv`;
  assert.deepEqual(createKeyOutcome(200, { ok: true, key, notice: "Copy it now.", replaced: true }), { ok: true, key, notice: "Copy it now.", replaced: true });
  assert.deepEqual(createKeyOutcome(403, { message: "the page is for the owner" }), { ok: false, message: CREATE_REFUSED });
  assert.deepEqual(createKeyOutcome(503, null), { ok: false, message: CREATE_FAILED });
  assert.deepEqual(createKeyOutcome(200, { key: "<img src=x>", notice: "n" }), { ok: false, message: CREATE_FAILED });
  assert.deepEqual(createKeyOutcome(200, "text"), { ok: false, message: CREATE_FAILED });
  assert.equal(createKeyLabel(false), "Create key");
  assert.equal(createKeyLabel(true), "Create a new key");
});

// ---------- AI usage ----------

test("bar steps are 4% steps of the budget, at least one step for any use, full at or over the budget", () => {
  assert.equal(barStep(0, 1000), 0);
  assert.equal(barStep(1, 1000), 4);
  assert.equal(barStep(500, 1000), 52);
  assert.equal(barStep(480, 1000), 48);
  assert.equal(barStep(999, 1000), 100);
  assert.equal(barStep(1000, 1000), 100);
  assert.equal(barStep(5000, 1000), 100);
  assert.equal(barStep(1, 0), 100, "a zero budget fills the bar for any use");
  assert.equal(barStep(0, 0), 0);
  assert.equal(barStep(Number.NaN, 1000), 0);
  for (let t = 0; t <= 1200; t += 7) assert.ok(BAR_STEPS.includes(barStep(t, 1000)), `step for ${t}`);
  assert.deepEqual([...BAR_STEPS], Array.from({ length: 26 }, (_, i) => i * 4));
});

test("the stylesheet defines a width for every bar step, and no inline style is needed", () => {
  const css = readFileSync(join(ROOT, "styles", "pages", "admin-tabs.css"), "utf8");
  for (const n of BAR_STEPS) assert.match(css, new RegExp(`\\.usage-fill\\.w-${n} \\{\\s*width: ${n}%;\\s*\\}`), `w-${n}`);
  for (const f of ["integrations-tab.tsx", "ai-usage-tab.tsx", "privacy-tab.tsx", "audit-tab.tsx", "mcp-key-create.tsx"]) {
    assert.doesNotMatch(readFileSync(join(ROOT, "components", "admin", f), "utf8"), /\bstyle=\{/, f);
  }
});

test("the usage window is the last 14 UTC days, newest first", () => {
  const w = usageWindow(new Date("2026-12-03T23:30:00.000Z"));
  assert.equal(w.days.length, USAGE_DAYS);
  assert.equal(w.to, "2026-12-03");
  assert.equal(w.from, "2026-11-20");
  assert.equal(w.since, "2026-11-20T00:00:00.000Z");
  assert.deepEqual(w.days.slice(0, 2), ["2026-12-03", "2026-12-02"]);
});

test("the AI usage view fills missing days with 0, marks a day over the budget and counts items per purpose", () => {
  const at = new Date("2026-12-03T10:00:00.000Z");
  const v = aiUsageView(
    {
      days: [
        { day: "2026-12-03", tokens: 25_000 },
        { day: "2026-12-01", tokens: 120_000 },
      ],
      facts: [
        { purpose: "chat_extract", count: 42 },
        { purpose: "card_extract", count: 1 },
        { purpose: "new_purpose", count: 3 },
      ],
      drafts: { total: 5, simulated: 5 },
    },
    100_000,
    "simulator",
    at,
  );
  assert.equal(v.days.length, 14);
  assert.equal(v.days[0].label, "Today, Thu 3 Dec");
  assert.equal(v.days[0].tokens, "25,000");
  assert.equal(v.days[0].fillClass, "usage-fill w-24");
  assert.equal(v.days[1].fillClass, "usage-fill w-0");
  assert.equal(v.days[2].over, true);
  assert.equal(v.days[2].fillClass, "usage-fill w-100 over");
  assert.equal(v.days[2].tokens, "1,20,000", "Indian digit grouping");
  assert.match(v.days[2].summary, /120% of the daily budget/);
  assert.equal(v.today, "25,000");
  assert.equal(v.todayLeft, "75,000");
  assert.equal(v.total, "1,45,000");
  assert.equal(v.sentence, "Today 25,000 of 1,00,000 tokens are used.");
  assert.equal(v.simulated, true);
  assert.equal(v.simulatedNote, "Simulated: the Simulators use no paid tokens");
  assert.equal(SIMULATED_NOTE, v.simulatedNote);
  assert.deepEqual(
    v.items.map((i) => [i.label, i.count, i.note]),
    [
      ["Read from WhatsApp chats", "42", "facts"],
      ["Read from business cards", "1", "fact"],
      ["new purpose", "3", "facts"],
      ["Drafts written", "5", "5 Simulated"],
    ],
  );
  assert.equal(v.itemsEmpty, null);
  assert.equal(purposeWords("email_extract"), "Read from email");
});

test("live mode says nothing about Simulators; an empty fortnight and a used-up or zero budget say so", () => {
  const at = new Date("2026-12-03T10:00:00.000Z");
  const empty = { days: [], facts: [], drafts: { total: 0, simulated: 0 } };
  const live = aiUsageView(empty, 1000, "live", at);
  assert.equal(live.simulated, false);
  assert.match(live.itemsEmpty ?? "", /Nothing was made by the AI in the last 14 days/);
  assert.match(aiUsageView({ ...empty, days: [{ day: "2026-12-03", tokens: 1000 }] }, 1000, "live", at).sentence, /used up/);
  assert.match(aiUsageView(empty, 0, "live", at).sentence, /budget is 0 tokens/);
});

// ---------- Data and privacy ----------

test("the retention table lists every rule of RETENTION in plain words with its reference", () => {
  const rows = retentionRows();
  assert.equal(rows.length, Object.keys(RETENTION).length);
  assert.deepEqual(rows.find((r) => r.key === "audit_log"), { key: "audit_log", label: "Audit log", window: "2 years", note: "Personal fields are masked when each row is written.", ref: "AC-R33.9" });
});

test("the export search trims and bounds the text, and lists people with links to the owner export", () => {
  assert.equal(exportSearch({ find: "  Asha   Rao " }), "Asha Rao");
  assert.equal(exportSearch({ find: "   " }), null);
  assert.equal(exportSearch({}), null);
  assert.equal(exportSearch({ find: "x".repeat(500) })?.length, 80);
  assert.deepEqual(exportPickerView(null, []), { search: "", results: [], message: null });
  const v = exportPickerView("asha", [
    { id: "p1/../x", name: "Asha Test", status: "active" },
    { id: "p2", name: "Asha Withdrawn", status: "withdrawn" },
  ]);
  assert.equal(v.results[0].href, "/api/people/p1%2F..%2Fx/export");
  assert.equal(v.results[1].status, "Withdrew");
  assert.equal(v.message, null);
  assert.match(exportPickerView("zz", []).message ?? "", /Erased people are not listed/);
  assert.match(exportPickerView("a", Array.from({ length: EXPORT_PICKER_LIMIT }, (_, i) => ({ id: `p${i}`, name: "A", status: "active" as const }))).message ?? "", /first 20 matches/);
  assert.match(exportPickerView("a", null).message ?? "", /could not run/);
  assert.equal(likeEscape("50%_a\\b"), "50\\%\\_a\\\\b");
});

test("the checkpoint summary shows seq, the short hash, the time in the workspace zone and the signature check", () => {
  assert.equal(checkpointSummary(null, "UTC"), null);
  const s = checkpointSummary({ seq: 12, headHash: "a".repeat(64), headHashShort: "a".repeat(16), at: "2026-12-01T06:30:00.000Z", keyId: "k1", signatureValid: true, sentence: "ok" }, "Asia/Kolkata");
  assert.deepEqual(s, { seq: 12, hashShort: "a".repeat(16), at: "1 Dec 2026, 12:00", atIso: "2026-12-01T06:30:00.000Z", valid: true, sentence: "ok" });
  assert.equal(statusBadge("signature_valid").word, "Signature valid");
  assert.equal(statusBadge("signature_invalid").tone, "bad");
});

test("Complete erasure from the tab answers on the tab with the same fixed codes", () => {
  const rows = adminErasureViews([{ id: "r1", personId: "p1", who: "Asha", requested: "1 Dec", due: "31 Dec", overdue: false, completeAction: "/api/erasure/r1/complete", completeLabel: "Complete erasure" }]);
  assert.equal(rows[0].completeAction, "/api/erasure/r1/complete?back=admin");
  assert.equal(erasureLocationFor("admin", "/?erasure=completed"), "/admin?tab=privacy&erasure=completed");
  assert.equal(erasureLocationFor("admin", "/?error=erasure_not_found"), "/admin?tab=privacy&error=erasure_not_found");
  assert.equal(erasureLocationFor("admin", "/somewhere-else"), "/admin?tab=privacy");
  assert.equal(erasureLocationFor(null, "/?erasure=completed"), "/?erasure=completed", "Today keeps its own answer");
  assert.equal(erasureLocationFor("https://evil.example", "/?erasure=completed"), "/?erasure=completed");
  assert.equal(privacyNotice({ erasure: "completed" })?.kind, "status");
  assert.equal(privacyNotice({ error: "erasure_failed" })?.kind, "alert");
  assert.equal(privacyNotice({ error: "nope" }), null);
  // CR-02 W3-L8: the rotate route's results, in fixed words, on this tab.
  assert.deepEqual(privacyNotice({ key: "rotated" }), { kind: "status", text: KEY_RESULTS.rotated });
  assert.deepEqual(privacyNotice({ error: "key_owner_only" }), { kind: "alert", text: KEY_RESULTS.key_owner_only });
  assert.equal(privacyNotice({ key: "anything" }), null);
  assert.equal(rotateKeyLocation("rotated"), "/admin?tab=privacy&key=rotated");
  assert.equal(rotateKeyLocation("key_unavailable"), "/admin?tab=privacy&error=key_unavailable");
});

// ---------- Audit log ----------

test("the audit query keeps only well-formed filters and bounds the page", () => {
  assert.deepEqual(parseAuditQuery({}), { page: 1, action: null, person: null, from: null, to: null });
  assert.deepEqual(parseAuditQuery({ page: "3", action: "draft.", person: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", from: "2026-12-01", to: "2026-12-05" }), {
    page: 3,
    action: "draft.",
    person: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    from: "2026-12-01",
    to: "2026-12-05",
  });
  assert.equal(parseAuditQuery({ action: "draft.approve" }).action, "draft.approve");
  for (const bad of ["draft", "%", "draft.%", "'; DROP", "DRAFT.", ".x", "a.b.c"]) assert.equal(parseAuditQuery({ action: bad }).action, null, bad);
  for (const p of ["0", "-1", "1.5", "x", String(MAX_AUDIT_PAGE + 1)]) assert.equal(parseAuditQuery({ page: p }).page, 1, p);
  assert.equal(parseAuditQuery({ from: "2026-02-30" }).from, null);
  assert.equal(parseAuditQuery({ person: "not-a-uuid" }).person, null);
  assert.deepEqual([parseAuditQuery({ from: "2026-12-05", to: "2026-12-01" }).from, parseAuditQuery({ from: "2026-12-05", to: "2026-12-01" }).to], ["2026-12-01", "2026-12-05"]);
});

test("actors are named by role or kind, never by a personal value", () => {
  assert.equal(actorWords("m1", "owner"), "Owner");
  assert.equal(actorWords("m1", "staff"), "Staff member");
  assert.equal(actorWords("m1", "owner", "asha@example.com"), "asha@example.com (owner)");
  assert.equal(actorWords("m1", "staff", "ravi@example.com"), "ravi@example.com (staff member)");
  assert.equal(actorWords("person:11111111-1111-4111-8111-111111111111", null), "Visitor");
  assert.equal(actorWords("mcp", null), "MCP");
  for (const a of ["system", "system:card_photo_purge", "job:retention", ""]) assert.equal(actorWords(a, null), "System", a);
  assert.equal(actorWords("11111111-1111-4111-8111-111111111111", null), "Former member");
  assert.equal(actorWords("someone@example.com", null), "System");
});

test("the before and after summary is short, keeps masked values hidden and puts changes first", () => {
  assert.equal(changeSummary({ status: "withdrawn" }, { status: "active", via: "visitor_form" }), "status: withdrawn → active; via: visitor_form");
  assert.equal(changeSummary(null, { name: "[masked]", stallWindowDays: 30 }), "name: hidden; stallWindowDays: 30");
  assert.equal(changeSummary({ name: "[masked]", days: 45 }, { name: "[masked]", days: 30 }), "days: 45 → 30", "unchanged fields are left out");
  assert.equal(changeSummary(null, null), "No details recorded");
  assert.equal(changeSummary(null, { facts: ["a", "b", "c"], ok: true, person: "11111111-1111-4111-8111-111111111111" }), "facts: 3 items; ok: yes; person: …111111");
  assert.equal(changeSummary(null, { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 }), "a: 1; b: 2; c: 3; d: 4; 2 more");
  assert.equal(changeSummary(null, { reason: "x".repeat(100) }).length < 40, true);
  assert.equal(changeSummary({ nested: { email: "[masked]" } }, null), "nested: details → none");
  assert.doesNotMatch(changeSummary(null, { email: "[masked]", phone: "[masked]" }), /@|\+91/);
});

const rec = (over: Partial<AuditRecord>): AuditRecord => ({
  id: "a1",
  at: "2026-12-01T06:30:00.000Z",
  actor: "m1",
  actorRole: "owner",
  actorEmail: null,
  action: "settings.update",
  entity: "workspace",
  entityId: "11111111-1111-4111-8111-111111111111",
  before: null,
  after: null,
  ...over,
});

test("the audit tab view: rows in plain words with the code, the zone, the pager and the person link", () => {
  const PERSON = "22222222-2222-4222-8222-222222222222";
  const filters = parseAuditQuery({ action: "person.", page: "2" });
  const v = auditTabView({ rows: [rec({}), rec({ id: "a2", action: "person.withdraw", entity: "person", entityId: PERSON, actor: `person:${PERSON}`, actorRole: null, actorEmail: "should-not-show@example.com" })], hasMore: true, timeZone: "Asia/Kolkata" }, filters);
  assert.equal(v.rows[0].at, "1 Dec 2026, 12:00");
  assert.equal(v.rows[0].action, "Workspace settings changed");
  assert.equal(v.rows[0].code, "settings.update");
  assert.equal(v.rows[0].actor, "Owner");
  assert.equal(v.rows[0].entity, "Workspace");
  assert.equal(v.rows[0].entityRef, "…11111111");
  assert.equal(v.rows[1].actor, "Visitor", "a visitor is never named, even if an email were joined");
  assert.equal(v.rows[1].personHref, `/admin?tab=audit&action=person.&person=${PERSON}`);
  assert.equal(v.sentence, `Rows ${AUDIT_PAGE_SIZE + 1} to ${AUDIT_PAGE_SIZE + 2}, newest first, filtered. Personal values are masked when each row is written.`);
  assert.equal(v.prevHref, "/admin?tab=audit&action=person.");
  assert.equal(v.nextHref, "/admin?tab=audit&action=person.&page=3");
  assert.equal(v.clearHref, "/admin?tab=audit");
  assert.equal(v.customAction, null);
  assert.equal(auditTabView({ rows: [], hasMore: false, timeZone: "UTC" }, parseAuditQuery({ action: "draft.approve" })).customAction, "draft.approve");
  const none = auditTabView({ rows: [], hasMore: false, timeZone: "UTC" }, parseAuditQuery({}));
  assert.equal(none.sentence, "No changes are recorded yet.");
  assert.equal(none.prevHref, null);
  assert.equal(none.nextHref, null);
  assert.equal(none.clearHref, null);
  assert.match(auditTabView(null, parseAuditQuery({})).sentence, /could not be loaded/);
});

test("the action filter choices are prefixes the query accepts", () => {
  for (const c of ACTION_FILTERS) if (c.value !== "") assert.equal(parseAuditQuery({ action: c.value }).action, c.value, c.value);
});

test("the audit SQL compares the action prefix with left(), not LIKE, and pages newest first", () => {
  assert.match(AUDIT_SQL, /left\(a\.action, length\(\$2::text\)\) = \$2::text/);
  assert.doesNotMatch(AUDIT_SQL, /LIKE/i);
  assert.match(AUDIT_SQL, /ORDER BY a\.created_at DESC, a\.id DESC LIMIT \$7 OFFSET \$8$/);
});

/** Every audit action code in the code base: recordAudit calls, the DraftAction type and the definer functions' INSERTs. */
function actionCodesInCode(): Set<string> {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|sql)$/.test(name)) files.push(p);
    }
  };
  for (const d of ["src", "app", "mcp", "seed", "db/migrations"]) walk(join(ROOT, d));
  const codes = new Set<string>();
  const CODE = /["'`]([a-z][a-z_]*\.[a-z][a-z_]*)["'`]/g;
  for (const f of files) {
    if (f.endsWith(join("src", "views", "admin-audit.ts"))) continue;
    const text = readFileSync(f, "utf8");
    if (f.endsWith(".sql")) {
      for (const m of text.matchAll(/INSERT INTO (?:public\.)?audit_log\b[^;]*/g)) {
        const values = m[0].slice(m[0].indexOf("VALUES"));
        for (const c of values.matchAll(/'([a-z][a-z_]*\.[a-z][a-z_]*)'/g)) codes.add(c[1]);
      }
      continue;
    }
    for (const m of text.matchAll(/\baction:\s*([^\n]*)/g)) {
      const expr = m[1].split(/,\s*(?:entity|entityId|actor|before|after|ctx)\s*:/)[0];
      for (const c of expr.matchAll(CODE)) codes.add(c[1]);
      // A code built in a template, such as `review.${resolution === "merged" ? "merge" : "keep_apart"}`: the branches of the
      // conditional are the codes, the compared value is not.
      for (const t of expr.matchAll(/`([a-z][a-z_]*)\.\$\{([^`]*)\}`/g)) for (const w of t[2].matchAll(/[?:]\s*["']([a-z][a-z_]*)["']/g)) codes.add(`${t[1]}.${w[1]}`);
    }
    for (const m of text.matchAll(/type DraftAction\s*=([^;]+);/g)) for (const c of m[1].matchAll(CODE)) codes.add(c[1]);
  }
  return codes;
}

test("every audit action code used in the code base has plain words (CR1-R51.2)", () => {
  const codes = actionCodesInCode();
  // The scan must find the known writers, or it has stopped working.
  for (const known of ["settings.update", "draft.approve", "review.merge", "review.keep_apart", "person.erase", "mcp_key.revoke", "person.create_from_card"]) assert.ok(codes.has(known), `scan finds ${known}`);
  const missing = [...codes].filter((c) => !Object.hasOwn(ACTION_WORDS, c)).sort();
  assert.deepEqual(missing, [], "add these codes to ACTION_WORDS in src/views/admin-audit.ts");
  for (const [code, words] of Object.entries(ACTION_WORDS)) {
    assert.match(words, /^[A-Z][^!]*[a-z]$/, `${code}: one plain phrase`);
    assert.equal(actionWords(code), words);
  }
  assert.equal(actionWords("future.thing_done"), "Future thing done");
});

// ---------- time zone ----------

test("times format in the workspace zone and fall back to UTC for an unknown zone", () => {
  assert.equal(safeTimeZone("Not/AZone"), "UTC");
  assert.equal(safeTimeZone(null), "UTC");
  assert.equal(zonedDateTime("2026-12-01T20:00:00.000Z", "Asia/Kolkata"), "2 Dec 2026, 01:30");
  assert.equal(zonedDate("2026-12-01T20:00:00.000Z", "Not/AZone"), "1 Dec 2026");
  assert.equal(zonedDateTime("garbage", "UTC"), "Unknown time");
});
