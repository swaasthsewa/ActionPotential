// CR-02 tasks W2-J5 and W2-J6 (CR2-R30.1, CR2-R30.2, CR2-R30.3, CR2-R30.4, CR2-P3): the Go live checks (src/ops/go-live.ts),
// the /ops Workspaces Go live cell, the owner's read-only status on /admin, the own-identifier rules and the Business details
// tab's view and action, and the MCP key's no-script answer. Pure: fake stores only. Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canGoLive, checkPill, GO_LIVE_WORDS, goLiveChecks, openChecks, type GoLiveFacts } from "../../src/ops/go-live.ts";
import { GO_LIVE_CHECKS } from "../../src/ops/contracts.ts";
import { groupOwn, OWN_MAX_PER_KIND, parseOwnValue } from "../../src/ops/own-identifiers.ts";
import { goLiveRow, workspacesView, WORKSPACE_ERRORS } from "../../src/views/ops-workspaces.ts";
import { ownerGoLiveView } from "../../src/views/admin-go-live.ts";
import { BUSINESS_RESULTS, businessAction, businessNotice, businessView } from "../../src/views/admin-business.ts";
import { ADMIN_TABS } from "../../src/views/admin.ts";
import { INTEGRATION_RESULTS, integrationsNotice, integrationsResultHref } from "../../src/views/admin-integrations.ts";
import { ACTION_FILTERS, actionWords, actorWords } from "../../src/views/admin-audit.ts";
import { opsActionWords } from "../../src/views/ops-audit.ts";
import { costingRates } from "../../src/ops/unit-cost-rates.ts";
import type { AddOwnResult, OwnKind, RemoveOwnResult } from "../../src/ops/own-identifiers.ts";

const WS = "33333333-3333-4333-8333-333333333333";
const ID = "44444444-4444-4444-8444-444444444444";
const MEMBER = "55555555-5555-4555-8555-555555555555";

const facts = (extra: Partial<GoLiveFacts> = {}): GoLiveFacts => ({
  sandbox: true,
  demo: false,
  liveSince: null,
  grievanceContactSet: true,
  planCode: "starter",
  ...extra,
});

// ─── W2-J5: the checks ───

test("CR2-R30.1: goLiveChecks answers the four checks in order; grievance contact and plan block, MFA and domain do not", () => {
  const s = goLiveChecks(facts({ grievanceContactSet: false, planCode: null }));
  assert.deepEqual(s.checks.map((c) => c.id), [...GO_LIVE_CHECKS]);
  assert.deepEqual(s.checks.map((c) => c.ok), [false, false, true, true]);
  assert.deepEqual(openChecks(s).map((c) => c.id), ["grievance_contact", "plan"]);
  assert.equal(s.live, false);
  assert.equal(s.liveSince, null);
  assert.equal(s.checks[2]?.words, GO_LIVE_WORDS.mfa_not_available);
  assert.match(s.checks[2]?.words ?? "", /^Not available yet\./);
  assert.equal(s.checks[3]?.words, GO_LIVE_WORDS.domain_not_required);
  assert.deepEqual(goLiveChecks(facts()).checks.map((c) => c.ok), [true, true, true, true]);
  assert.match(goLiveChecks(facts()).checks[1]?.words ?? "", /\(starter\)/);
});

test("CR2-R30.1: canGoLive only from Sandbox mode, never for a demo copy, only with every check met", () => {
  assert.equal(canGoLive(facts()), true);
  assert.equal(canGoLive(facts({ grievanceContactSet: false })), false);
  assert.equal(canGoLive(facts({ planCode: null })), false);
  assert.equal(canGoLive(facts({ demo: true })), false);
  assert.equal(canGoLive(facts({ sandbox: false, liveSince: "2026-12-03T08:30:00.000Z" })), false);
  const live = goLiveChecks(facts({ sandbox: false, liveSince: "2026-12-03T08:30:00.000Z" }));
  assert.deepEqual([live.live, live.liveSince], [true, "2026-12-03T08:30:00.000Z"]);
});

test("checkPill: Open for a blocking check, Not available yet for MFA, Not required for the domain, Met otherwise", () => {
  const [g, p, m, d] = goLiveChecks(facts({ grievanceContactSet: false })).checks;
  assert.deepEqual(g && checkPill(g), { text: "Open", tone: "coral" });
  assert.deepEqual(p && checkPill(p), { text: "Met", tone: "leaf" });
  assert.deepEqual(m && checkPill(m), { text: "Not available yet", tone: "glass" });
  assert.deepEqual(d && checkPill(d), { text: "Not required", tone: "glass" });
});

test("CR2-R30.1: the /ops Workspaces cell offers Go live only when every check passes, Return to sandbox when live, nothing on a demo copy", () => {
  const ready = goLiveRow({ workspaceId: WS, ...facts() });
  assert.deepEqual([ready.action, ready.status, ready.summary, ready.live], ["go_live", "Sandbox mode", "All checks pass.", false]);
  const open = goLiveRow({ workspaceId: WS, ...facts({ grievanceContactSet: false, planCode: null }) });
  assert.deepEqual([open.action, open.summary], [null, "2 checks open."]);
  assert.deepEqual(open.checks.map((c) => [c.label, c.pill.text]), [
    ["Grievance contact", "Open"],
    ["Plan", "Open"],
    ["Owner sign-in second step", "Not available yet"],
    ["Own domain", "Not required"],
  ]);
  const live = goLiveRow({ workspaceId: WS, ...facts({ sandbox: false, liveSince: "2026-12-03T08:30:00.000Z" }) });
  assert.deepEqual([live.action, live.status], ["return_to_sandbox", "Live since 3 Dec 2026, 08:30 UTC"]);
  assert.equal(goLiveRow({ workspaceId: WS, ...facts({ sandbox: false }) }).status, "Live (no date recorded)");
  const demo = goLiveRow({ workspaceId: WS, ...facts({ demo: true }) });
  assert.deepEqual([demo.action, demo.status], [null, "Sandbox mode (demo copy)"]);
  for (const code of ["bad_reason", "demo_copy", "already_live", "already_sandbox", "checks_open"] as const) assert.match(WORKSPACE_ERRORS[code], /nothing was changed|stays in Sandbox mode/i);
});

test("workspacesView puts the Go live cell on the rows that have facts, and none on the others", () => {
  const at = new Date("2026-11-01T00:00:00Z");
  const base = { planCode: null, planVersion: null, priceMonthlyInr: null, memberCount: 1, createdAt: at, sandbox: true, demo: false };
  const v = workspacesView({
    summary: [{ id: WS, name: "Asha exports", ...base }, { id: ID, name: "Zed traders", ...base }],
    usage: [],
    storage: [],
    ai: [],
    rates: costingRates([], { inputPer1kInr: 0.5, outputPer1kInr: 1 }),
    charges: [],
    plans: [],
    catalogue: [],
    goLive: [{ workspaceId: WS, ...facts() }],
    month: "2026-12",
    page: 1,
    search: { q: null, refused: false },
  });
  assert.equal(v.rows.find((r) => r.id === WS)?.goLive?.action, "go_live");
  assert.equal(v.rows.find((r) => r.id === ID)?.goLive, null);
});

test("CR2-R30.2: the owner sees Sandbox mode with the open checks, Live since, and the operator's newest change, read-only", () => {
  const sandbox = ownerGoLiveView(facts({ grievanceContactSet: false }), null, "Asia/Kolkata");
  assert.equal(sandbox.status, "Sandbox mode");
  assert.match(sandbox.sentence, /simulated and labelled Simulated/);
  assert.match(sandbox.sentence, /1 check is open\.$/);
  assert.deepEqual(sandbox.checks.map((c) => c.pill.text), ["Open", "Met", "Not available yet", "Not required"]);
  assert.equal(sandbox.lastChange, null);
  assert.match(ownerGoLiveView(facts(), null, "UTC").sentence, /Every check below is met/);
  const live = ownerGoLiveView(facts({ sandbox: false, liveSince: "2026-12-03T20:00:00.000Z" }), { action: "live", reason: "Checks met.", at: "2026-12-03T20:00:00.000Z" }, "Asia/Kolkata");
  assert.deepEqual([live.status, live.tone], ["Live", "leaf"]);
  assert.match(live.sentence, /^Live since 4 Dec 2026\./);
  assert.equal(live.lastChange, "Went live on 4 Dec 2026, 01:30. Reason given by the operator: Checks met.");
  const back = ownerGoLiveView(facts(), { action: "sandbox", reason: "Paused.", at: "2026-12-05T10:00:00.000Z" }, "UTC");
  assert.match(back.lastChange ?? "", /^Returned to Sandbox mode on 5 Dec 2026, 10:00\./);
  assert.match(ownerGoLiveView(facts({ demo: true }), null, "UTC").sentence, /^This is a demo copy\. It stays in Sandbox mode/);
});

test("audit words: the go live and business detail codes, the operator actor and the new filters", () => {
  assert.equal(actionWords("workspace.go_live"), "Workspace went live");
  assert.equal(actionWords("workspace.return_to_sandbox"), "Workspace returned to Sandbox mode");
  assert.equal(actionWords("own_identifier.add"), "Business detail added");
  assert.equal(actionWords("own_identifier.remove"), "Business detail removed");
  assert.equal(actorWords(`operator:${ID}`, null), "Site operator");
  assert.ok(ACTION_FILTERS.some((f) => f.value === "workspace."));
  assert.ok(ACTION_FILTERS.some((f) => f.value === "own_identifier."));
  assert.equal(opsActionWords("workspace_went_live"), "Workspace went live");
  assert.equal(opsActionWords("workspace_returned_to_sandbox"), "Workspace returned to Sandbox mode");
});

// ─── W2-J6: own identifiers ───

test("CR2-R30.3: parseOwnValue normalises phones (E.164, Indian by default), emails, GSTIN and SKU, and refuses the rest", () => {
  assert.deepEqual(parseOwnValue("phone", "99999 01001"), { ok: true, value: "+919999901001" });
  assert.deepEqual(parseOwnValue("phone", "+91 99999-01002"), { ok: true, value: "+919999901002" });
  assert.deepEqual(parseOwnValue("phone", "12345"), { ok: false, error: "bad_phone" });
  assert.deepEqual(parseOwnValue("email", " Sales@Example.COM "), { ok: true, value: "sales@example.com" });
  assert.deepEqual(parseOwnValue("email", "sales@example"), { ok: false, error: "bad_email" });
  assert.deepEqual(parseOwnValue("gstin", "27aaaaa0000a1z5"), { ok: true, value: "27AAAAA0000A1Z5" });
  assert.deepEqual(parseOwnValue("gstin", "27 AAAAA 0000 A1Z5"), { ok: true, value: "27AAAAA0000A1Z5" });
  for (const bad of ["27AAAAA0000A1Z", "27AAAAA0000A1Y5", "2AAAAAA0000A1Z5", "27AAAAA0000A0Z5"]) assert.deepEqual(parseOwnValue("gstin", bad), { ok: false, error: "bad_gstin" }, bad);
  assert.deepEqual(parseOwnValue("sku", " KIT-500 "), { ok: true, value: "KIT-500" });
  assert.deepEqual(parseOwnValue("sku", "x".repeat(40)), { ok: true, value: "x".repeat(40) });
  assert.deepEqual(parseOwnValue("sku", "x".repeat(41)), { ok: false, error: "bad_sku" });
  for (const kind of ["phone", "email", "gstin", "sku"] as const) {
    assert.deepEqual(parseOwnValue(kind, "   "), { ok: false, error: `bad_${kind}` });
    assert.deepEqual(parseOwnValue(kind, undefined), { ok: false, error: `bad_${kind}` });
    assert.deepEqual(parseOwnValue(kind, "a\u0000b"), { ok: false, error: `bad_${kind}` });
  }
});

test("CR2-R30.3: groupOwn answers the contract's four lists", () => {
  assert.deepEqual(
    groupOwn([
      { kind: "phone", value: "+919999901001" },
      { kind: "sku", value: "KIT-500" },
      { kind: "email", value: "sales@example.com" },
      { kind: "gstin", value: "27AAAAA0000A1Z5" },
      { kind: "phone", value: "+919999901002" },
    ]),
    { phones: ["+919999901001", "+919999901002"], emails: ["sales@example.com"], gstins: ["27AAAAA0000A1Z5"], skus: ["KIT-500"] },
  );
});

function fakeOwnStore(opts: { add?: AddOwnResult; remove?: RemoveOwnResult } = {}) {
  const calls: unknown[][] = [];
  return {
    calls,
    store: {
      addOwn: async (ws: string, actor: string, kind: OwnKind, value: string): Promise<AddOwnResult> => {
        calls.push(["add", ws, actor, kind, value]);
        return opts.add ?? { ok: true, id: ID };
      },
      removeOwn: async (ws: string, actor: string, id: string): Promise<RemoveOwnResult> => {
        calls.push(["remove", ws, actor, id]);
        return opts.remove ?? { ok: true };
      },
    },
  };
}

const owner = { workspaceId: WS, memberId: MEMBER, role: "owner" as const };

test("CR2-R30.3: the Business details action adds a normalised value or removes by id, as the member; bad input writes nothing", async () => {
  const f = fakeOwnStore();
  assert.equal(await businessAction(f.store, owner, { action: "add", kind: "phone", value: "99999 01003" }), "/admin?tab=business&saved=added");
  assert.equal(await businessAction(f.store, owner, { action: "remove", id: ID.toUpperCase() }), "/admin?tab=business&saved=removed");
  assert.deepEqual(f.calls, [
    ["add", WS, MEMBER, "phone", "+919999901003"],
    ["remove", WS, MEMBER, ID],
  ]);
  for (const [form, code] of [
    [{ action: "add", kind: "gstin", value: "not a gstin" }, "bad_gstin"],
    [{ action: "add", kind: "email", value: "x" }, "bad_email"],
    [{ action: "add", kind: "fax", value: "1" }, "bad_request"],
    [{ action: "remove", id: "nope" }, "bad_request"],
    [{ action: "rename" }, "bad_request"],
  ] as const) {
    const g = fakeOwnStore();
    assert.equal(await businessAction(g.store, owner, form), `/admin?tab=business&error=${code}`, JSON.stringify(form));
    assert.equal(g.calls.length, 0);
  }
  assert.equal(await businessAction(fakeOwnStore({ add: { ok: false, code: "duplicate" } }).store, owner, { action: "add", kind: "sku", value: "KIT" }), "/admin?tab=business&error=duplicate");
  assert.equal(await businessAction(fakeOwnStore({ add: { ok: false, code: "too_many" } }).store, owner, { action: "add", kind: "sku", value: "KIT" }), "/admin?tab=business&error=too_many");
  assert.equal(await businessAction(fakeOwnStore({ remove: { ok: false, code: "not_found" } }).store, owner, { action: "remove", id: ID }), "/admin?tab=business&error=not_found");
  const staff = fakeOwnStore();
  assert.equal(await businessAction(staff.store, { ...owner, role: "staff" }, { action: "add", kind: "sku", value: "KIT" }), "/admin");
  assert.equal(staff.calls.length, 0);
});

test("CR2-R30.3: the Business details view lists four sections, phones grouped, and full lists offer no add form", () => {
  const empty = businessView([]);
  assert.deepEqual(empty.sections.map((s) => s.heading), ["Phone numbers", "Email addresses", "GSTIN", "Product codes (SKU)"]);
  assert.match(empty.sentence, /^Nothing listed yet/);
  const v = businessView([
    { id: "1", kind: "phone", value: "+919999901001", createdAt: "2026-12-01T00:00:00.000Z" },
    { id: "2", kind: "gstin", value: "27AAAAA0000A1Z5", createdAt: "2026-12-01T00:00:00.000Z" },
  ]);
  assert.deepEqual(v.sections[0]?.items, [{ id: "1", display: "+91 99999 01001" }]);
  assert.deepEqual(v.sections[2]?.items, [{ id: "2", display: "27AAAAA0000A1Z5" }]);
  assert.equal(v.sentence, "2 entries listed. Drafts may mention them without a source.");
  const full = businessView(Array.from({ length: OWN_MAX_PER_KIND }, (_, i) => ({ id: String(i), kind: "sku" as const, value: `S${i}`, createdAt: "2026-12-01T00:00:00.000Z" })));
  assert.equal(full.sections[3]?.canAdd, false);
  assert.equal(full.sections[0]?.canAdd, true);
  assert.equal(businessNotice({ saved: "added" })?.text, BUSINESS_RESULTS.added.text);
  assert.equal(businessNotice({ error: "bad_sku" })?.kind, "alert");
  assert.equal(businessNotice({ error: "<script>" }), null);
  assert.ok(ADMIN_TABS.some((t) => t.id === "business" && t.label === "Business details"));
});

test("CR2-R30.4: a form post without script is sent back to the Integrations tab with fixed words, never to a page of its own", () => {
  assert.equal(integrationsResultHref("needs_script"), "/admin?tab=integrations&error=key-needs-script");
  assert.equal(integrationsNotice({ error: "key-needs-script" }), INTEGRATION_RESULTS["key-needs-script"]);
  assert.match(INTEGRATION_RESULTS["key-needs-script"]?.text ?? "", /^No key was made\./);
});
