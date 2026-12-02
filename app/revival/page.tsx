// /revival (task 23.5). UNVERIFIED: Next.js is not installed here. The logic is in src/views/revival.ts.
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient, sessionOrRedirect } from "../../src/web-data.ts";
import { loadRevivalData } from "../../src/views/revival-store.ts";
import { reviveErrorMessage, revivalPageView } from "../../src/views/revival.ts";
import { Simulated, StatusBadge } from "../../components/shell.tsx";

export const dynamic = "force-dynamic";

export default async function RevivalPage({ searchParams }: { searchParams?: Promise<{ error?: string | string[] }> }) {
  const session = await sessionOrRedirect();
  const q = await searchParams;
  const flash = reviveErrorMessage(Array.isArray(q?.error) ? q?.error[0] : q?.error);
  let view;
  try {
    view = revivalPageView({ ok: true, data: await loadRevivalData(await workspaceClient(), session.workspaceId) });
  } catch (e) {
    logFailure("/revival", e);
    view = revivalPageView({ ok: false });
  }
  return (
    <main className="app-page">
      <h1>Revival</h1>
      <p className="app-lede">{view.sentence}</p>
      {flash ? (
        <p className="app-error" role="alert">
          {flash}
        </p>
      ) : null}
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
        {view.rows.map((r) => (
          <li key={r.opportunityId} className="app-card">
            <h2>
              {r.name}: score {r.score}
            </h2>
            <p>
              <StatusBadge kind="stalled" />
            </p>
            <p>
              {r.summary} {r.simulated ? <Simulated /> : null}
            </p>
            <p className="app-status">{r.stallReason}</p>
            {r.simulated ? (
              <p className="app-muted">
                <Simulated /> A Simulator read why this deal stalled.
              </p>
            ) : null}
            <p>
              Last contact {r.lastContact} ({r.daysQuiet} days ago)
            </p>
            <details>
              <summary>Why this score</summary>
              <ul className="app-factors">
                {r.factors.map((f) => (
                  <li key={f.label}>
                    {f.label}: {f.points} of {f.max}
                  </li>
                ))}
              </ul>
            </details>
            {r.evidence.length > 0 ? (
              <details>
                <summary>Evidence</summary>
                <ul className="app-factors">
                  {r.evidence.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              </details>
            ) : null}
            <form method="post" action="/api/revival/revive" className="auth-form">
              <input type="hidden" name="opportunityId" value={r.opportunityId} />
              <label>
                Channel
                <select name="channel" defaultValue="whatsapp">
                  <option value="whatsapp">WhatsApp</option>
                  <option value="email">Email</option>
                </select>
              </label>
              <label>
                Why you are getting in touch now
                <input name="reasonNow" required maxLength={500} />
              </label>
              <button type="submit">Revive</button>
            </form>
          </li>
        ))}
      </ul>
    </main>
  );
}
