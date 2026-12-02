// /settings (task 11.3), owner only. UNVERIFIED: Next.js is not installed here. The logic is in src/views/settings.ts.
import { sessionOrRedirect, settingsStore } from "../../src/web-data.ts";
import { ownerOnlyView } from "../../src/views/error-pages.ts";
import { OwnerOnly } from "../../components/owner-only.tsx";
import { settingsErrorText, settingsView } from "../../src/views/settings.ts";
import { Field, PageSummary } from "../../components/shell.tsx";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams?: Promise<{ error?: string; saved?: string }> }) {
  const session = await sessionOrRedirect();
  // CR1-R13.1: a staff member sees the refusal here, not a redirect with a hidden error.
  const refused = ownerOnlyView(session.role, "/settings");
  if (refused) return <OwnerOnly title="Settings" view={refused} />;
  const q = (await searchParams) ?? {};
  const view = settingsView(session.role, await (await settingsStore()).get(session.workspaceId));
  return (
    <main className="app-page">
      <h1>Settings</h1>
      <PageSummary sentence={view.sentence} fallback="Settings for your workspace." />
      {q.saved ? <p role="status">Saved.</p> : null}
      {settingsErrorText(q.error) ? (
        <p role="alert" className="app-error">{settingsErrorText(q.error)}</p>
      ) : null}
      {view.needsGrievance ? <p role="status" className="app-status">{view.needsGrievance}</p> : null}
      {view.state === "ready" ? (
        <form method="post" action="/api/settings" className="auth-form">
          {view.fields.map((f) => (
            <Field key={f.name} label={f.label} hint={f.hint}>
              {f.name === "consentNoticeDefault" ? (
                <textarea name={f.name} defaultValue={f.value} rows={6} maxLength={2000} />
              ) : (
                <input name={f.name} defaultValue={f.value} required={f.required} type={f.name === "stallWindowDays" ? "number" : "text"} />
              )}
            </Field>
          ))}
          <button type="submit" className="app-button">Save settings</button>
        </form>
      ) : (
        <p role="alert" className="app-error">{view.sentence}</p>
      )}
      <section aria-labelledby="mcp-key-heading">
        <h2 id="mcp-key-heading">MCP key</h2>
        <p>An MCP key lets Kiro read your workspace through the ActionPotential MCP server. The key is shown once and only its hash is stored. Creating a new key stops the old one working.</p>
        <form method="post" action="/api/settings/mcp-key">
          <button type="submit" className="app-button">Create MCP key</button>
        </form>
      </section>
    </main>
  );
}
