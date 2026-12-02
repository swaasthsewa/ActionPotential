import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GRIEVANCE_REQUIRED,
  parseSettings,
  requireGrievanceContact,
  saveSettings,
  settingsView,
  validTimezone,
  type SettingsStore,
  type WorkspaceSettings,
} from "../../src/views/settings.ts";
import { auditView, createPgSettingsStore } from "../../src/views/settings-store.ts";
import { PAGE_REFUSAL } from "../../src/platform/auth/roles.ts";

const base: WorkspaceSettings = { name: "Acme", grievanceContact: null, consentNoticeDefault: null, stallWindowDays: 45, timezone: "Asia/Kolkata" };
const good = { name: "Acme", grievanceContact: "help@example.org", consentNoticeDefault: "", stallWindowDays: "30", timezone: "Asia/Kolkata" };
const owner = { workspaceId: "w1", role: "owner" as const, userId: "u1" };

function fakeStore(initial: WorkspaceSettings | null) {
  const calls: { before: WorkspaceSettings; after: WorkspaceSettings; actor: string }[] = [];
  const store: SettingsStore = {
    get: async () => initial,
    update: async (_ws, actor, before, after) => void calls.push({ actor, before, after }),
  };
  return { store, calls };
}

test("staff are refused the settings page", () => {
  assert.throws(() => settingsView("staff", base), (e: Error) => e.message === PAGE_REFUSAL);
});

test("the owner sees five fields with the defaults and a grievance prompt while it is missing", () => {
  const v = settingsView("owner", base);
  assert.deepEqual(v.fields.map((f) => f.name), ["name", "grievanceContact", "consentNoticeDefault", "stallWindowDays", "timezone"]);
  assert.equal(v.fields[3].value, "45");
  assert.equal(v.fields[4].value, "Asia/Kolkata");
  assert.equal(v.needsGrievance, GRIEVANCE_REQUIRED);
  assert.equal(settingsView("owner", { ...base, grievanceContact: "a@b.co" }).needsGrievance, null);
});

test("a missing workspace gives an error state", () => {
  assert.equal(settingsView("owner", null).state, "error");
});

test("parseSettings validates every field", () => {
  assert.equal(parseSettings({ ...good, name: " " }).ok, false);
  assert.equal(parseSettings({ ...good, grievanceContact: "" }).ok, false);
  assert.equal(parseSettings({ ...good, stallWindowDays: "0" }).ok, false);
  assert.equal(parseSettings({ ...good, stallWindowDays: "1.5" }).ok, false);
  assert.equal(parseSettings({ ...good, stallWindowDays: "366" }).ok, false);
  assert.equal(parseSettings({ ...good, timezone: "Mars/Base" }).ok, false);
  assert.equal(parseSettings({ ...good, consentNoticeDefault: "x".repeat(2001) }).ok, false);
  const ok = parseSettings(good);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.value.stallWindowDays, 30);
    assert.equal(ok.value.consentNoticeDefault, null);
  }
});

test("timezone check accepts IANA names and rejects junk", () => {
  assert.ok(validTimezone("Asia/Kolkata"));
  assert.ok(validTimezone("UTC"));
  assert.equal(validTimezone("not a zone"), false);
  assert.equal(validTimezone(""), false);
});

test("saving as the owner updates the store with before and after values", async () => {
  const { store, calls } = fakeStore(base);
  const r = await saveSettings(store, owner, good);
  assert.equal(r.ok, true);
  // CR1-R51.1: the settings live on the Workspace tab of /admin.
  assert.equal(r.location, "/admin?tab=workspace&saved=1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].actor, "u1");
  assert.equal(calls[0].before.grievanceContact, null);
  assert.equal(calls[0].after.stallWindowDays, 30);
});

test("saving with no change writes nothing", async () => {
  const { store, calls } = fakeStore({ ...base, grievanceContact: "help@example.org", stallWindowDays: 30 });
  const r = await saveSettings(store, owner, good);
  assert.equal(r.message, "Nothing changed.");
  assert.equal(calls.length, 0);
});

test("staff cannot save and invalid input writes nothing", async () => {
  const { store, calls } = fakeStore(base);
  const staff = await saveSettings(store, { ...owner, role: "staff" }, good);
  assert.equal(staff.ok, false);
  assert.equal(staff.location, "/admin", "staff go to /admin, which shows the owner-only refusal");
  const bad = await saveSettings(store, owner, { ...good, grievanceContact: "" });
  assert.equal(bad.ok, false);
  assert.match(bad.location, /^\/admin\?tab=workspace&error=contact$/);
  assert.equal(calls.length, 0);
});

test("the grievance guard refuses until a contact is set", () => {
  assert.deepEqual(requireGrievanceContact(base), { ok: false, reason: GRIEVANCE_REQUIRED, href: "/admin?tab=workspace" });
  assert.equal(requireGrievanceContact(null).ok, false);
  assert.equal(requireGrievanceContact({ grievanceContact: "  " }).ok, false);
  assert.equal(requireGrievanceContact({ grievanceContact: "help@example.org" }).ok, true);
});

test("the audit view never carries the contact or notice text", () => {
  const a = auditView({ ...base, grievanceContact: "secret@example.org", consentNoticeDefault: "hello" });
  assert.equal(JSON.stringify(a).includes("secret@example.org"), false);
  assert.equal(a.grievanceContactSet, true);
  assert.equal(a.consentNoticeLength, 5);
});

test("the Postgres store updates the row and writes one audit row inside the workspace transaction", async () => {
  const sql: string[] = [];
  const client = {
    query: async (q: string) => {
      sql.push(q);
      return { rows: q.startsWith("SELECT clock_offset_days") ? [{ clock_offset_days: 0 }] : [] };
    },
  };
  const ws = "11111111-1111-4111-8111-111111111111";
  await createPgSettingsStore(client).update(ws, "u1", base, { ...base, grievanceContact: "a@b.co" });
  assert.equal(sql[0], "BEGIN");
  assert.ok(sql.some((q) => q.startsWith("UPDATE workspaces")));
  assert.ok(sql.some((q) => q.startsWith("INSERT INTO audit_log")));
  assert.equal(sql.at(-1), "COMMIT");
});
