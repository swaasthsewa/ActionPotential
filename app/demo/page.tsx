// /demo (task 25.2, AC-R13.1, AC-R46.1): the three Demo_Personas. Public. Each button makes a private Demo_Copy and signs in.
import { demoEnabled } from "../../src/web-data.ts";
import { demoErrorText, demoPageView } from "../../src/views/demo.ts";

export const dynamic = "force-dynamic";

export default async function DemoPage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  const q = (await searchParams) ?? {};
  const view = demoPageView(demoEnabled());
  const error = demoErrorText(q.error);
  return (
    <main className="app-page">
      <h1>Try ActionPotential</h1>
      <p className="app-lede">{view.sentence}</p>
      {error ? (
        <p role="alert" className="app-error">
          {error}
        </p>
      ) : null}
      {view.enabled ? (
        <ul className="app-list">
          {view.personas.map((p) => (
            <li key={p.persona} className="app-card">
              <h2>{p.label}</h2>
              <p>{p.hint}</p>
              <form method="post" action="/api/auth/demo">
                <input type="hidden" name="persona" value={p.persona} />
                <button type="submit">Sign in as {p.label.toLowerCase()}</button>
              </form>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="app-muted">Everything in a demo copy is sample data. The AI is simulated, and nothing is ever sent to anyone.</p>
      <p>
        <a href="/signin">Sign in to your own workspace</a>
      </p>
    </main>
  );
}
