// / is Today (task 39). UNVERIFIED: Next.js is not installed here. The logic is in src/views/today.ts.
import { logFailure } from "../src/web-log.ts";
import { isDemoCopy, loadToday, sessionOrRedirect } from "../src/web-data.ts";
import { todayPageView } from "../src/views/today.ts";
import { demoActionsFor, demoErrorText } from "../src/views/demo.ts";

export const dynamic = "force-dynamic";

export default async function TodayPage({ searchParams }: { searchParams?: Promise<{ demo_error?: string }> }) {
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
    view = todayPageView({ ok: true, summary: await loadToday(session.workspaceId) });
  } catch (e) {
    logFailure("/", e);
    view = todayPageView({ ok: false });
  }
  return (
    <main className="app-page">
      <h1>Today</h1>
      <p className="app-lede">{view.sentence}</p>
      {view.state === "error" ? (
        <p className="app-error" role="alert">
          Something went wrong on our side, and nothing was changed.
        </p>
      ) : null}
      {view.action ? (
        <a className="app-button" href={view.action.href}>
          {view.action.label}
        </a>
      ) : null}
      <ul className="app-list">
        {view.lists.map((l) => (
          <li key={l.key} className="app-card">
            <h2>{l.label}</h2>
            <a href={l.href}>{l.linkLabel}</a>
          </li>
        ))}
      </ul>
      {demo ? (
        <section id="demo-actions" aria-labelledby="demo-actions-h" className="app-card">
          <h2 id="demo-actions-h">Demo actions</h2>
          <p>This is a demo copy with sample data. Each action runs the real feature on that data.</p>
          {demoErrorText(q.demo_error) ? (
            <p role="alert" className="app-error">
              {demoErrorText(q.demo_error)}
            </p>
          ) : null}
          <ul className="demo-actions">
            {demoActionsFor(session.role).map((a) => (
              <li key={a.action}>
                <form method="post" action="/api/demo/action">
                  <input type="hidden" name="action" value={a.action} />
                  <button type="submit">{a.label}</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
