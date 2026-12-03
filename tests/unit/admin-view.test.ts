// The /admin shell (CR-01 task 52.1): CR1-R51.1 (owners only, /settings redirects to the Workspace tab), CR1-R51.2 (the tabs),
// CR1-R13.1 (staff get the owner-only refusal on the page), AC-R35.2.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ADMIN_TABS, adminHeadline, adminTab, adminTabLinks, flatQuery, settingsRedirect } from "../../src/views/admin.ts";
import { OWNER_ONLY_TEXT, ownerOnlyView } from "../../src/views/error-pages.ts";

test("the eight tabs in order, each a ?tab= link (CR1-R51.2; Business details, CR2-R30.3)", () => {
  assert.deepEqual(
    ADMIN_TABS.map((t) => t.id),
    ["workspace", "business", "members", "integrations", "ai", "privacy", "audit", "plan"],
  );
  assert.deepEqual(
    ADMIN_TABS.map((t) => t.label),
    ["Workspace", "Business details", "Members and roles", "Integrations", "AI usage", "Data and privacy", "Audit log", "Plan and usage"],
  );
  const links = adminTabLinks("members");
  assert.deepEqual(links.map((l) => l.href), ADMIN_TABS.map((t) => `/admin?tab=${t.id}`));
  assert.deepEqual(links.filter((l) => l.current).map((l) => l.id), ["members"], "exactly one current tab");
});

test("an unknown, missing or repeated ?tab= falls back to the Workspace tab or the first value", () => {
  assert.equal(adminTab(undefined), "workspace");
  assert.equal(adminTab(""), "workspace");
  assert.equal(adminTab("settings"), "workspace");
  assert.equal(adminTab("toString"), "workspace");
  assert.equal(adminTab("<script>"), "workspace");
  assert.equal(adminTab("audit"), "audit");
  assert.equal(adminTab(["privacy", "members"]), "privacy");
});

test("the header is one plain sentence with the members, MCP keys and open erasure requests", () => {
  assert.equal(adminHeadline({ members: 3, mcpKeys: 1, openErasureRequests: 0 }), "3 members, 1 MCP key and no open erasure requests");
  assert.equal(adminHeadline({ members: 1, mcpKeys: 0, openErasureRequests: 2 }), "1 member, no MCP keys and 2 open erasure requests");
  assert.equal(adminHeadline({ members: 0, mcpKeys: 2, openErasureRequests: 1 }), "No members, 2 MCP keys and 1 open erasure request");
  assert.equal(adminHeadline(null), "Members, settings and records of your workspace");
  for (const s of [adminHeadline({ members: 2, mcpKeys: 1, openErasureRequests: 1 }), adminHeadline(null)]) assert.ok(!s.includes("!"));
});

test("/settings redirects to the Workspace tab and keeps only code-shaped ?saved= and ?error= values (CR1-R51.1)", () => {
  assert.equal(settingsRedirect({}), "/admin?tab=workspace");
  assert.equal(settingsRedirect({ saved: "1" }), "/admin?tab=workspace&saved=1");
  assert.equal(settingsRedirect({ error: "stall" }), "/admin?tab=workspace&error=stall");
  assert.equal(settingsRedirect({ error: "Your account is locked" }), "/admin?tab=workspace", "free text is dropped");
  assert.equal(settingsRedirect({ error: "x&tab=audit" }), "/admin?tab=workspace", "no query smuggling");
  assert.equal(settingsRedirect({ next: "/evil" }), "/admin?tab=workspace", "other keys are dropped");
});

test("flatQuery takes the first value of a repeated key", () => {
  assert.deepEqual(flatQuery({ tab: ["members", "audit"], saved: "1", none: undefined }), { tab: "members", saved: "1", none: undefined });
  assert.deepEqual(flatQuery(undefined), {});
});

test("staff get the owner-only refusal on /admin and on any tab; the owner gets none (CR1-R13.1)", () => {
  for (const p of ["/admin", "/admin?tab=members", "/admin?tab=workspace"]) {
    assert.deepEqual(ownerOnlyView("staff", p), { message: OWNER_ONLY_TEXT, link: { label: "Go to Today", href: "/" } }, p);
    assert.equal(ownerOnlyView("owner", p), null, p);
  }
});

test("the page: refusal before any read, tab links with aria-current, every other tab from components/admin with the shared props", () => {
  const src = readFileSync("app/admin/page.tsx", "utf8");
  const refusal = src.indexOf('ownerOnlyView(session.role, "/admin")');
  assert.ok(refusal > 0 && refusal < src.indexOf("membersStore()"), "the refusal comes before the first read");
  assert.match(src, /aria-current=\{t\.current \? "page" : undefined\}/);
  // The Plan and usage tab (CR-01 task 65.2, CR1-R59) replaced the phase E2 placeholder.
  for (const c of ["IntegrationsTab", "AiUsageTab", "PrivacyTab", "AuditTab", "WorkspaceTab", "MembersTab", "PlanTab"]) assert.match(src, new RegExp(`<${c} \\{\\.\\.\\.props\\} />`), c);
  assert.doesNotMatch(src, /PLAN_PLACEHOLDER|come with the operator console/);
  assert.match(src, /import "\.\.\/\.\.\/styles\/pages\/admin\.css";/);
});

test("the Workspace tab keeps the five settings fields, the saved and error notices, and posts to /api/settings", () => {
  const src = readFileSync("components/admin/workspace-tab.tsx", "utf8");
  assert.match(src, /action="\/api\/settings"/);
  assert.match(src, /className="card pad-lg admin-form admin-workspace-form"/);
  assert.match(src, /settingsErrorText\(query\.error\)/);
  assert.match(src, /query\.saved/);
  assert.match(src, /Save settings/);
  const route = readFileSync("app/api/settings/route.ts", "utf8");
  assert.match(route, /WORKSPACE_SETTINGS_HREF\}&error=unavailable/);
  assert.doesNotMatch(route, /"\/settings/);
});

test("no inline styles on the admin and invite pages (CSP style-src 'self')", () => {
  for (const f of ["app/admin/page.tsx", "components/admin/workspace-tab.tsx", "components/admin/members-tab.tsx", "components/admin/invite-link.tsx", "app/invite/[token]/page.tsx"]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /\bstyle=\{/, f);
  }
});
