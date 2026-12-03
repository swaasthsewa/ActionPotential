// The morning brief settings (CR-02 W2-D4; CR2-R21.3; D3 = A), for zone ZJ to mount in the /admin Integrations tab:
//   <MorningBriefSettings session={session} query={query} />
// Server component; the admin page has already checked that the session is the owner. One plain form (no JavaScript) posts
// to POST /api/reminders/brief: on or off, the webhook URL (never shown back: the page names only its host), the format and
// the local time. A second form removes the saved webhook. Notices come from ?brief= and ?brief_error= (src/views/today-brief.ts).
import "../../styles/pages/today-reminders.css";
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient } from "../../src/web-data.ts";
import type { SessionInfo } from "../../src/platform/auth/session.ts";
import { createPgBriefSettingsStore, type BriefSettingsRead } from "../../src/modules/scheduler-jobs/brief-pg-store.ts";
import { BRIEF_ANCHOR, briefNotice, briefSettingsView } from "../../src/views/today-brief.ts";

export interface MorningBriefSettingsProps {
  session: SessionInfo;
  query: Record<string, string | undefined>;
}

export async function MorningBriefSettings({ session, query }: MorningBriefSettingsProps) {
  let current: BriefSettingsRead | null = null;
  let failed = false;
  try {
    current = await createPgBriefSettingsStore(await workspaceClient()).get(session.workspaceId);
  } catch (e) {
    logFailure("/admin morning brief", e);
    failed = true;
  }
  const view = briefSettingsView(current);
  const notice = briefNotice(query);
  return (
    <section id={BRIEF_ANCHOR} className="card pad-lg stack brief-settings" aria-labelledby="brief-h">
      <div className="atab-section-head">
        <span className="kicker">Reminders</span>
        <h2 id="brief-h">Morning brief</h2>
      </div>
      {notice ? (
        <p role={notice.kind} className={`card pad ${notice.kind === "alert" ? "tint-coral" : "tint-leaf"} small`}>
          {notice.text}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="card pad tint-coral small">
          The morning brief settings could not be loaded right now. Nothing was changed. Try again in a moment.
        </p>
      ) : (
        <>
          <p className="small" data-brief-status={view.enabled ? "on" : "off"}>
            {view.status}
          </p>
          <p className="muted small">{view.contents}</p>
          <form method="post" action={view.action} className="brief-form">
            <div className="brief-toggle">
              <input id="brief-enabled" type="checkbox" name="enabled" value="on" defaultChecked={view.enabled} />
              <label htmlFor="brief-enabled">Post a morning brief every day</label>
            </div>
            <div className="field">
              <label htmlFor="brief-url">Webhook address</label>
              <input
                id="brief-url"
                type="url"
                name="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://"
                aria-describedby="brief-url-hint"
              />
              <p id="brief-url-hint" className="small muted">
                {view.webhookWords}. {view.hasWebhook ? "Leave this empty to keep it, or paste a new address to replace it." : "Paste the incoming webhook address from Slack, Discord or Zapier."} It must start
                with https:// and reach a public address.
              </p>
            </div>
            <fieldset className="brief-formats">
              <legend className="field-label">Format</legend>
              {view.formats.map((f) => (
                <div key={f.value} className="brief-format">
                  <input id={`brief-format-${f.value}`} type="radio" name="format" value={f.value} defaultChecked={f.value === view.format} />
                  <label htmlFor={`brief-format-${f.value}`}>{f.label}</label>
                </div>
              ))}
            </fieldset>
            <div className="field">
              <label htmlFor="brief-time">Time ({view.timeZone})</label>
              <input id="brief-time" type="time" name="time" required step={60} defaultValue={view.time} />
            </div>
            <button type="submit" className="btn primary">
              Save morning brief
            </button>
          </form>
          {view.hasWebhook ? (
            <form method="post" action={view.action}>
              <input type="hidden" name="remove" value="1" />
              <button type="submit" className="btn line sm">
                Remove the webhook
              </button>
            </form>
          ) : null}
        </>
      )}
    </section>
  );
}
