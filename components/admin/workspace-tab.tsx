// /admin Workspace tab (CR-01 task 52.1; CR1-R51.1, CR1-R51.2, AC-R14.1a, AC-R14.2, AC-R14.5, AC-R26.5): the workspace name,
// grievance contact, default consent notice, stall window and time zone, moved here from the old /settings page. Server
// component. The form posts to /api/settings, which answers /admin?tab=workspace&saved=1 or &error=<code>; the codes map to
// fixed words in src/views/settings.ts, so no text from the URL is shown. Above the form, the read-only Go live status and its
// checks (CR-02 W2-J5, CR2-R30.2; components/admin/go-live-status.tsx). Styles: styles/pages/admin.css.
import { logFailure } from "../../src/web-log.ts";
import { settingsStore } from "../../src/web-data.ts";
import { settingsErrorText, settingsView, type SettingsPageView } from "../../src/views/settings.ts";
import { GoLiveStatusPanel } from "./go-live-status.tsx";
import type { AdminTabProps } from "./tab-props.ts";

export async function WorkspaceTab({ session, query }: AdminTabProps) {
  let view: SettingsPageView;
  let timeZone = "UTC";
  try {
    const settings = await (await settingsStore()).get(session.workspaceId);
    timeZone = settings?.timezone ?? "UTC";
    view = settingsView(session.role, settings);
  } catch (e) {
    logFailure("/admin workspace", e);
    view = { state: "error", sentence: "Settings could not be loaded right now. Nothing was changed. Try again in a moment.", fields: [], needsGrievance: null };
  }
  const error = settingsErrorText(query.error);
  return (
    <section className="admin-section" aria-labelledby="admin-workspace-h">
      <div className="admin-section-head">
        <h2 id="admin-workspace-h">Workspace</h2>
        <p className="muted">{view.state === "ready" ? view.sentence : "Settings for your workspace."}</p>
      </div>
      {query.saved ? (
        <p role="status" className="app-status">
          Saved.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="app-error">
          {error}
        </p>
      ) : null}
      {view.needsGrievance ? (
        <p role="status" className="app-status admin-warn">
          {view.needsGrievance}
        </p>
      ) : null}
      <GoLiveStatusPanel workspaceId={session.workspaceId} timeZone={timeZone} />
      {view.state === "ready" ? (
        <form method="post" action="/api/settings" className="card pad-lg admin-form admin-workspace-form">
          {view.fields.map((f) => {
            const id = `ws-${f.name}`;
            return (
              <div key={f.name} className="field">
                <label htmlFor={id}>{f.label}</label>
                {f.name === "consentNoticeDefault" ? (
                  <textarea id={id} name={f.name} defaultValue={f.value} rows={6} maxLength={2000} aria-describedby={`${id}-hint`} />
                ) : (
                  <input
                    id={id}
                    name={f.name}
                    defaultValue={f.value}
                    required={f.required}
                    type={f.name === "stallWindowDays" ? "number" : "text"}
                    aria-describedby={`${id}-hint`}
                  />
                )}
                <p id={`${id}-hint`} className="small muted">
                  {f.hint}
                </p>
              </div>
            );
          })}
          <div className="admin-form-actions">
            <button type="submit" className="btn primary">
              Save settings
            </button>
          </div>
        </form>
      ) : (
        <p role="alert" className="app-error">
          {view.sentence}
        </p>
      )}
    </section>
  );
}
