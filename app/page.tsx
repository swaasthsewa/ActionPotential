// / is Today (task 39). UNVERIFIED: Next.js is not installed here. The logic is in src/views/today.ts.
import { logFailure } from "../src/web-log.ts";
import { loadToday, sessionOrRedirect } from "../src/web-data.ts";
import { todayPageView } from "../src/views/today.ts";

export const dynamic = "force-dynamic";

export default async function TodayPage() {
  const session = await sessionOrRedirect();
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
    </main>
  );
}
