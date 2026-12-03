// /admin (CR-01 tasks 52.1 and 52.2; CR1-R51.1, CR1-R51.2, CR1-R13.1, Addendum OD-W and 16.2): the owner's workspace admin, in
// the dashboard design. UNVERIFIED: Next.js is not installed here. Staff see the owner-only refusal on this page. The header is
// the "Admin" kicker and one sentence about the workspace; the tabs are server-rendered links (?tab=) with aria-current, and
// only the chosen tab is rendered. Workspace and Members and roles are built here; Business details (CR-02 W2-J6), Integrations,
// AI usage, Data and privacy, Audit log and Plan and usage (CR-01 task 65.2, CR1-R59) come from components/admin/*-tab.tsx.
// The Workspace tab also shows the Go live status (CR-02 W2-J5).
// Logic: src/views/admin.ts, src/views/settings.ts and src/views/admin-members.ts. Styles: styles/pages/admin.css.
import "../../styles/pages/admin.css";
import { logFailure } from "../../src/web-log.ts";
import { isDemoCopy, membersStore, sessionOrRedirect } from "../../src/web-data.ts";
import { ownerOnlyView } from "../../src/views/error-pages.ts";
import { adminHeadline, adminTab, adminTabLinks, flatQuery, type AdminSummary, type AdminTabId } from "../../src/views/admin.ts";
import { OwnerOnly } from "../../components/owner-only.tsx";
import { WorkspaceTab } from "../../components/admin/workspace-tab.tsx";
import { BusinessTab } from "../../components/admin/business-tab.tsx";
import { MembersTab } from "../../components/admin/members-tab.tsx";
import { IntegrationsTab } from "../../components/admin/integrations-tab.tsx";
import { AiUsageTab } from "../../components/admin/ai-usage-tab.tsx";
import { PrivacyTab } from "../../components/admin/privacy-tab.tsx";
import { AuditTab } from "../../components/admin/audit-tab.tsx";
import { PlanTab } from "../../components/admin/plan-tab.tsx";
import type { AdminTabProps } from "../../components/admin/tab-props.ts";
import { LimitNotices } from "../../components/limit-notices.tsx";

export const dynamic = "force-dynamic";

function TabPanel({ tab, props }: { tab: AdminTabId; props: AdminTabProps }) {
  switch (tab) {
    case "workspace":
      return <WorkspaceTab {...props} />;
    case "business":
      return <BusinessTab {...props} />;
    case "members":
      return <MembersTab {...props} />;
    case "integrations":
      return <IntegrationsTab {...props} />;
    case "ai":
      return <AiUsageTab {...props} />;
    case "privacy":
      return <PrivacyTab {...props} />;
    case "audit":
      return <AuditTab {...props} />;
    case "plan":
      return <PlanTab {...props} />;
  }
}

export default async function AdminPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await sessionOrRedirect();
  // CR1-R13.1: a staff member sees the refusal here, before anything of the workspace is read.
  const refused = ownerOnlyView(session.role, "/admin");
  if (refused) return <OwnerOnly title="Admin" view={refused} />;
  const query = flatQuery(await searchParams);
  const tab = adminTab(query.tab);
  let summary: AdminSummary | null = null;
  try {
    summary = await (await membersStore()).summary(session.workspaceId);
  } catch (e) {
    logFailure("/admin summary", e);
  }
  // A failed check reads as a demo copy, so a judged screen never shows a notice by mistake (CR1-R56.8).
  let demo = true;
  try {
    demo = await isDemoCopy(session.workspaceId);
  } catch (e) {
    logFailure("/admin demo check", e);
  }
  return (
    <main className="ap-wrap admin-page">
      <header className="admin-head">
        {/* The kicker sits inside the h1, so the heading names the page before the sentence (AC-R34.9), as on Today. */}
        <h1 className="admin-title">
          <span className="kicker">
            Admin<span className="sr-suffix">:</span>
          </span>{" "}
          <span className="admin-sentence">{adminHeadline(summary)}</span>
        </h1>
      </header>
      {/* CR1-R56.4, CR1-R56.8: the plan's 80% notices, never on a demo copy. */}
      <LimitNotices session={session} demo={demo} />
      <nav className="admin-tabs" aria-label="Admin sections">
        <ul className="admin-tabs-track">
          {adminTabLinks(tab).map((t) => (
            <li key={t.id}>
              <a className="admin-tab" href={t.href} aria-current={t.current ? "page" : undefined}>
                {t.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="admin-panel" data-tab={tab}>
        <TabPanel tab={tab} props={{ session, query }} />
      </div>
    </main>
  );
}
