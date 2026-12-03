// / is Today for a signed-in member (task 39; CR-01 task 21.2, CR1-R29.1 to CR1-R29.3, page spec D2 "Header" and "KPI row")
// and the public showcase for everyone else (CR-01 task 37.1, CR1-R25.1, Addendum 15.7). UNVERIFIED: Next.js is not installed
// here. The Today logic is in src/views/today.ts and its reads in src/views/today-store.ts; the showcase reads only Sample_Data
// (src/views/showcase.ts, CR1-P5). Without a session cookie no database is touched, so the showcase works with Postgres stopped.
// A demo-copy member sees the showcase at /?view=showcase, where the Judge_Tour's first two steps live.
import "../styles/pages/today.css";
import "../styles/pages/today-reminders.css";
import "../styles/pages/trust.css";
import { headers } from "next/headers";
import { logFailure } from "../src/web-log.ts";
import { demoEnabled, isDemoCopy, loadToday, openErasureRequests } from "../src/web-data.ts";
import { requireSession } from "../src/auth-server.ts";
import { tokenFromCookieHeader } from "../src/platform/auth/cookie.ts";
import type { SessionInfo } from "../src/platform/auth/session.ts";
import { loadShowcaseHome, wantsShowcase, type ShowcaseMode } from "../src/views/showcase.ts";
import { ShowcaseHome } from "../components/showcase/home.tsx";
import { erasureRequestViews, erasureResultText, type ErasureRequestView } from "../src/views/erasure.ts";
import { systemNow } from "../src/platform/clock/index.ts";
import { ErasureRequests } from "../components/trust/erasure-requests.tsx";
import { NoticeToast } from "../components/stitch/notice-toast.tsx";
import { todayDashboardView } from "../src/views/today.ts";
import { demoActionsFor, demoErrorText } from "../src/views/demo.ts";
import { Simulated } from "../components/shell.tsx";
import { CopyBriefButton } from "../components/today/copy-brief.tsx";
import { LimitNotices, LimitRefusalNotice } from "../components/limit-notices.tsx";
import { UserReminderList } from "../components/today/reminder-list.tsx";
import { reminderNotice, TODAY_REMINDERS_ANCHOR } from "../src/views/today-reminders.ts";
import { QuickLead } from "../components/quick-lead/quick-lead.tsx";

export const dynamic = "force-dynamic";

type HomeQuery = { demo_error?: string; done?: string; erasure?: string; error?: string; view?: string };

/** The signed-in member, or null for a visitor. No cookie means no lookup; a lookup that fails shows the public page. */
async function memberOrNull(): Promise<SessionInfo | null> {
  if (tokenFromCookieHeader((await headers()).get("cookie")) === null) return null;
  try {
    const gate = await requireSession();
    return gate.ok ? gate.session : null;
  } catch (e) {
    logFailure("/ session", e);
    return null;
  }
}

function Showcase({ mode }: { mode: ShowcaseMode }) {
  let enabled = false;
  try {
    enabled = demoEnabled();
  } catch (e) {
    logFailure("/ demo flag", e);
  }
  return <ShowcaseHome view={loadShowcaseHome({ mode, demoEnabled: enabled })} />;
}

export default async function HomePage({ searchParams }: { searchParams?: Promise<HomeQuery> }) {
  const q = (await searchParams) ?? {};
  const session = await memberOrNull();
  if (!session) return <Showcase mode="visitor" />;
  let demo = false;
  try {
    demo = await isDemoCopy(session.workspaceId);
  } catch (e) {
    logFailure("/ demo check", e);
  }
  if (demo && wantsShowcase(q.view)) return <Showcase mode="copy" />;
  return <TodayPage session={session} q={q} demo={demo} />;
}

async function TodayPage({ session, q, demo }: { session: SessionInfo; q: HomeQuery; demo: boolean }) {
  let view;
  try {
    view = todayDashboardView({ ok: true, dashboard: await loadToday(session.workspaceId), demo });
  } catch (e) {
    logFailure("/", e);
    view = todayDashboardView({ ok: false });
  }
  const demoError = demoErrorText(q.demo_error);
  // CR1-R42.4: the owner's open erasure requests, and the fixed words for /?erasure= and /?error= after "Complete erasure".
  let erasures: ErasureRequestView[] | null = null;
  if (session.role === "owner") {
    try {
      erasures = erasureRequestViews(await openErasureRequests(session.workspaceId), systemNow());
    } catch (e) {
      logFailure("/ erasure requests", e);
    }
  }
  const erasureDone = erasureResultText(q.erasure);
  const erasureError = erasureResultText(q.error);
  // CR2-R21.1: the fixed words after Done, Snooze or Add reminder (?done=reminder_..., ?error=reminder_...).
  const reminderMsg = reminderNotice({ done: q.done, error: q.error });
  return (
    <main className="ap-wrap today-page">
      <header className="today-head">
        {/* The kicker sits inside the h1, so the page heading names the page ("Today · {workspace}") before the status
            sentence (AC-R34.9); the hidden colon keeps the two apart for screen readers. */}
        <h1 className="today-title">
          {view.kicker ? (
            <>
              <span className="kicker">
                {view.kicker}
                <span className="sr-suffix">:</span>
              </span>{" "}
            </>
          ) : null}
          <span className="today-sentence">{view.sentence}</span>
        </h1>
        <div className="today-buttons">
          {view.brief ? <CopyBriefButton brief={view.brief} /> : null}
          {view.revival ? (
            <a className="btn primary" href={view.revival.href}>
              {view.revival.label}
            </a>
          ) : null}
          {/* CR-02 W2-C4 (CR2-R20.1): the quick lead drawer (zone ZC). */}
          <QuickLead className="btn line" />
        </div>
      </header>

      {/* CR1-R56.4, CR1-R56.8: the plan's 80% notices (none on a demo copy), and the API limit's refusal (?error=limit_...). */}
      <LimitRefusalNotice session={session} error={q.error} />
      <LimitNotices session={session} demo={demo} />
      {erasureDone ? (
        <p className="app-status" role="status">
          {erasureDone}
        </p>
      ) : null}
      {erasureError ? (
        <p className="app-error" role="alert">
          {erasureError}
        </p>
      ) : null}
      {reminderMsg ? (
        <p className={reminderMsg.kind === "alert" ? "app-error" : "app-status"} role={reminderMsg.kind}>
          {reminderMsg.text}
        </p>
      ) : null}
      <NoticeToast message={erasureDone ? "Erasure complete" : null} />

      {view.state === "error" ? (
        <p className="app-error" role="alert">
          Something went wrong on our side, and nothing was changed.
        </p>
      ) : null}

      {view.kpis.length > 0 ? (
        <section className="today-kpis" aria-labelledby="today-kpis-h">
          <h2 id="today-kpis-h" className="visually-hidden">
            Key numbers
          </h2>
          <ul className="grid4 today-kpi-list">
            {view.kpis.map((k) => (
              <li key={k.key} className={k.tint ? `card pad ${k.tint}` : "card pad"} data-kpi={k.key}>
                <div className="kpi">
                  <p className="kpi-label">{k.label}</p>
                  <p className="kpi-value">{k.value}</p>
                  {k.note || k.simulated ? (
                    <p className="small muted today-kpi-note">
                      {k.note}
                      {k.simulated ? <Simulated /> : null}
                    </p>
                  ) : null}
                  {k.link ? (
                    <a className="small today-kpi-link" href={k.link.href}>
                      {k.link.label}
                    </a>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {view.lists.length > 0 || view.action || view.reminders || view.userReminders ? (
        <section className="today-work" aria-labelledby="today-work-h">
          <h2 id="today-work-h">What needs you</h2>
          {view.reminders || view.userReminders ? (
            <section id={TODAY_REMINDERS_ANCHOR} className="card pad today-card today-reminders" aria-labelledby="today-reminders-h" data-list="reminders">
              <h3 id="today-reminders-h">Reminders due</h3>
              {/* CR2-R21.1: the user's own reminders, with Done and Snooze (components/today/reminder-list.tsx). */}
              {view.userReminders ? <UserReminderList view={view.userReminders} /> : null}
              {/* CR1-R32.5: the reminders "sent" Outcomes set, which a later Outcome closes. */}
              {view.reminders ? (
                <>
                  {view.userReminders ? <h4 className="today-ureminder-sub">Check for a reply</h4> : null}
                  <p className="small muted">{view.reminders.note}</p>
                  <ul className="today-reminder-list">
                    {view.reminders.items.map((r) => (
                      <li key={r.personId}>
                        <a href={r.href}>{r.name}</a> <span className={r.overdue ? "pill sun" : "pill glass"}>{r.due}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </section>
          ) : null}
          {view.lists.length > 0 ? (
            <ul className="today-cards">
              {view.lists.map((l) => (
                <li key={l.key} className="card pad today-card" data-list={l.key}>
                  <h3>{l.label}</h3>
                  <a href={l.href}>{l.linkLabel}</a>
                </li>
              ))}
            </ul>
          ) : null}
          {view.action ? (
            <a className="btn primary" href={view.action.href}>
              {view.action.label}
            </a>
          ) : null}
        </section>
      ) : null}

      {session.role === "owner" && (erasures === null || erasures.length > 0) ? <ErasureRequests requests={erasures} headingLevel={2} className="card pad today-erasure" /> : null}

      {demo ? (
        <section id="demo-actions" aria-labelledby="demo-actions-h" className="card pad today-demo">
          <h2 id="demo-actions-h">Demo actions</h2>
          <p>This is a demo copy with sample data. Each action runs the real feature on that data.</p>
          {demoError ? (
            <p role="alert" className="app-error">
              {demoError}
            </p>
          ) : null}
          <ul className="demo-actions">
            {demoActionsFor(session.role).map((a) => (
              <li key={a.action}>
                <form method="post" action="/api/demo/action">
                  <input type="hidden" name="action" value={a.action} />
                  <button type="submit" className="btn line">
                    {a.label}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
