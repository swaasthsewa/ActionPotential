// /admin Integrations tab (CR-01 task 52.3; CR1-R51.2, original task 34: AC-R14.4a, AC-R14.4b, AC-R19.3; CR-U07). Server
// component. Lists the workspace's MCP keys (short row id, created date, status), creates a key through the McpKeyCreate island
// (shown once, copyable) and revokes one with a plain form post to /api/settings/mcp-key/revoke, which writes one audit row.
// "How Kiro connects" shows the Power's server entry with the key as an environment reference. The page has already checked
// that the session is the owner. Logic in src/views/admin-integrations.ts; styles in styles/pages/admin-tabs.css.
import "../../styles/pages/admin-tabs.css";
import { logFailure } from "../../src/web-log.ts";
import { mcpKeyStore, settingsStore } from "../../src/web-data.ts";
import {
  CONNECT_STEPS,
  CREATE_ACTION,
  INTEGRATIONS_INTRO,
  LAST_USED_NOTE,
  MCP_DOCS_HREF,
  MCP_JSON_SNIPPET,
  REVOKE_ACTION,
  integrationsNotice,
  keysSentence,
  mcpKeyRows,
  type McpKeyRowView,
} from "../../src/views/admin-integrations.ts";
import { StatusBadge } from "../shell.tsx";
import { McpKeyCreate } from "./mcp-key-create.tsx";
import { LimitRefusalNotice } from "../limit-notices.tsx";
import type { AdminTabProps } from "./tab-props.ts";
import { MorningBriefSettings } from "../today/morning-brief-settings.tsx";

async function loadKeys(workspaceId: string): Promise<McpKeyRowView[] | null> {
  try {
    const [records, settings] = await Promise.all([(await mcpKeyStore()).list(workspaceId), (await settingsStore()).get(workspaceId)]);
    return mcpKeyRows(records, settings?.timezone ?? "UTC");
  } catch (e) {
    logFailure("/admin integrations keys", e);
    return null;
  }
}

export async function IntegrationsTab({ session, query }: AdminTabProps) {
  const rows = await loadKeys(session.workspaceId);
  const notice = integrationsNotice(query);
  const hasActive = rows?.some((r) => r.canRevoke) ?? false;
  return (
    <div className="atab-pane stack loose" data-tab="integrations">
      {notice ? (
        <p role={notice.kind} className={`card pad ${notice.kind === "alert" ? "tint-coral" : "tint-leaf"} atab-notice`}>
          {notice.text}
        </p>
      ) : null}
      <LimitRefusalNotice session={session} error={query.error} />

      <section className="card pad-lg stack" aria-labelledby="mcp-keys-h">
        <div className="atab-section-head">
          <span className="kicker">Integrations</span>
          <h2 id="mcp-keys-h">MCP keys</h2>
        </div>
        <p className="muted">{INTEGRATIONS_INTRO}</p>
        {rows === null ? (
          <p role="alert" className="card pad tint-coral small">
            The keys could not be loaded right now. Nothing was changed. Try again in a moment.
          </p>
        ) : (
          <>
            <p className="small">{keysSentence(rows)}</p>
            {rows.length > 0 ? (
              <ul className="mcp-key-list" aria-label="MCP keys">
                {rows.map((k) => (
                  <li key={k.id} className={`card pad ${k.canRevoke ? "tint-bg2" : "tint-glass"} mcp-key-item`} data-key-status={k.canRevoke ? "active" : "revoked"}>
                    <div className="mcp-key-facts">
                      <strong className="mono">Key {k.shortId}</strong>
                      <StatusBadge kind={k.badge} />
                      <span className="small muted">
                        Created <time dateTime={k.createdIso}>{k.created}</time>
                      </span>
                      {k.revoked ? <span className="small muted">Revoked {k.revoked}</span> : null}
                    </div>
                    {k.canRevoke ? (
                      <form method="post" action={REVOKE_ACTION}>
                        <input type="hidden" name="id" value={k.id} />
                        <button type="submit" className="btn line sm">
                          Revoke<span className="visually-hidden"> key {k.shortId}</span>
                        </button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="small muted">{LAST_USED_NOTE}</p>
            <McpKeyCreate action={CREATE_ACTION} hasActiveKey={hasActive} />
          </>
        )}
      </section>

      <section className="card pad-lg stack" aria-labelledby="kiro-connect-h">
        <h2 id="kiro-connect-h">How Kiro connects</h2>
        <ol className="stack tight atab-steps">
          {CONNECT_STEPS.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <figure className="stack tight atab-figure">
          <figcaption className="small muted">Server entry for mcp.json</figcaption>
          <pre className="atab-code mono">{MCP_JSON_SNIPPET}</pre>
        </figure>
        <p>
          <a href={MCP_DOCS_HREF}>Read the guide to the MCP server and the Kiro Power</a>
        </p>
      </section>

      {/* CR-02 W2-D4 (zone ZD): the opt-in morning brief; the form posts to /api/reminders/brief. */}
      <MorningBriefSettings session={session} query={query} />
    </div>
  );
}
