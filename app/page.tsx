// / is Today (task 39; CR-01 task 21.2, CR1-R29.1 to CR1-R29.3, page spec D2 "Header" and "KPI row"). UNVERIFIED: Next.js is
// not installed here. The logic is in src/views/today.ts; the reads are in src/views/today-store.ts.
import "../styles/pages/today.css";
import "../styles/pages/trust.css";
import { logFailure } from "../src/web-log.ts";
import { isDemoCopy, loadToday, openErasureRequests, sessionOrRedirect } from "../src/web-data.ts";
import { erasureRequestViews, erasureResultText, type ErasureRequestView } from "../src/views/erasure.ts";
import { systemNow } from "../src/platform/clock/index.ts";
import { ErasureRequests } from "../components/trust/erasure-requests.tsx";
import { NoticeToast } from "../components/stitch/notice-toast.tsx";
import { todayDashboardView } from "../src/views/today.ts";
import { demoActionsFor, demoErrorText } from "../src/views/demo.ts";
import { Simulated } from "../components/shell.tsx";
import { CopyBriefButton } from "../components/today/copy-brief.tsx";

export const dynamic = "force-dynamic";

export default async function TodayPage({ searchParams }: { searchParams?: Promise<{ demo_error?: string; erasure?: string; error?: string }> }) {
  const session = await sessionOrRedirect();
  const q = (await searchParams) ?? {};
  let demo = false;
  try {
    demo = await isDemoCopy(session.workspaceId);
  } catch (e) {
    logFailure("/ demo check", e);
  }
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
  return (
    <main className="ap-wrap today-page">
      <header className="today-head">
        {/* The kicker sits inside the h1, so the page heading names the page ("Today · {workspace}") before the status
            sentence (AC-R34.9); the hidden colon keeps the two apart for screen readers. */}
        <h1 className="today-title">
          {view.kicker ? (
            <>
              <span className="kicker">{view.kicker}</span>
              <span className="visually-hidden">: </span>
            </>
          ) : null}
          <span className="today-sentence">{view.sentence}</span>
        </h1>
        {view.brief || view.revival ? (
          <div className="today-buttons">
            {view.brief ? <CopyBriefButton brief={view.brief} /> : null}
            {view.revival ? (
              <a className="btn primary" href={view.revival.href}>
                {view.revival.label}
              </a>
            ) : null}
          </div>
        ) : null}
      </header>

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

      {view.lists.length > 0 || view.action || view.reminders ? (
        <section className="today-work" aria-labelledby="today-work-h">
          <h2 id="today-work-h">What needs you</h2>
          {view.reminders ? (
            <section className="card pad today-card today-reminders" aria-labelledby="today-reminders-h" data-list="reminders">
              <h3 id="today-reminders-h">{view.reminders.label}</h3>
              <p className="small muted">{view.reminders.note}</p>
              <ul className="today-reminder-list">
                {view.reminders.items.map((r) => (
                  <li key={r.personId}>
                    <a href={r.href}>{r.name}</a> <span className={r.overdue ? "pill sun" : "pill glass"}>{r.due}</span>
                  </li>
                ))}
              </ul>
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
