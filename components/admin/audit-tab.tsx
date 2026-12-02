// /admin Audit log tab (CR-01 task 52.4; CR1-R51.2, CR1-R51.3, OD-W tab 6, AC-R33.9). Server component. The masked audit_log
// rows, newest first, 50 a page, with GET filters (action family, person, from and to dates in the workspace's time zone). The
// table shows the time, who (by role, Visitor, System or MCP), the action in plain words with its code, the record and a short
// before and after summary; masked values stay hidden. Below 720 px each row stacks as a card. The page has already checked
// that the session is the owner. Logic in src/views/admin-audit.ts, reads in src/views/audit-store.ts; styles in
// styles/pages/admin-tabs.css.
import "../../styles/pages/admin-tabs.css";
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient } from "../../src/web-data.ts";
import { loadAuditPage } from "../../src/views/audit-store.ts";
import { auditTabView, parseAuditQuery, type AuditPage } from "../../src/views/admin-audit.ts";
import type { AdminTabProps } from "./tab-props.ts";

export async function AuditTab({ session, query }: AdminTabProps) {
  const filters = parseAuditQuery(query);
  let page: AuditPage | null = null;
  try {
    page = await loadAuditPage(await workspaceClient(), session.workspaceId, filters);
  } catch (e) {
    logFailure("/admin audit log", e);
  }
  const view = auditTabView(page, filters);
  return (
    <div className="atab-pane stack loose" data-tab="audit">
      <section className="card pad-lg stack" aria-labelledby="audit-h">
        <div className="atab-section-head">
          <span className="kicker">Audit log</span>
          <h2 id="audit-h">Every change, masked</h2>
        </div>
        <form method="get" action="/admin" className="audit-filters" aria-label="Filter the audit log">
          <input type="hidden" name="tab" value="audit" />
          {view.filters.person ? <input type="hidden" name="person" value={view.filters.person} /> : null}
          <div className="field">
            <label htmlFor="audit-action">Action</label>
            <select id="audit-action" name="action" defaultValue={view.filters.action ?? ""}>
              {view.customAction ? <option value={view.customAction}>{view.customAction}</option> : null}
              {view.actionChoices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="audit-from">From</label>
            <input id="audit-from" name="from" type="date" defaultValue={view.filters.from ?? ""} />
          </div>
          <div className="field">
            <label htmlFor="audit-to">To</label>
            <input id="audit-to" name="to" type="date" defaultValue={view.filters.to ?? ""} />
          </div>
          <div className="cluster audit-filter-actions">
            <button type="submit" className="btn primary">
              Filter
            </button>
            {view.clearHref ? (
              <a className="btn line" href={view.clearHref}>
                Clear filters
              </a>
            ) : null}
          </div>
        </form>
        {view.filters.person ? <p className="small">Showing rows about one person only.</p> : null}
        <p className="small" role={page === null ? "alert" : "status"}>
          {view.sentence}
        </p>
        <p className="small muted">Times are in {view.timeZone}.</p>
        {view.rows.length > 0 ? (
          <div className="atab-table-wrap">
            <table className="atab-table audit-table">
              <caption className="visually-hidden">Audit log rows, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Who</th>
                  <th scope="col">Action</th>
                  <th scope="col">Record</th>
                  <th scope="col">Before and after</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((r) => (
                  <tr key={r.id} data-action={r.code}>
                    <td data-label="Time">
                      <time dateTime={r.atIso}>{r.at}</time>
                    </td>
                    <td data-label="Who">{r.actor}</td>
                    <th scope="row" data-label="Action">
                      <span className="audit-action">{r.action}</span> <code className="audit-code">{r.code}</code>
                    </th>
                    <td data-label="Record">
                      {r.entity}
                      {r.entityRef ? <span className="mono small muted"> {r.entityRef}</span> : null}
                      {r.personHref ? (
                        <>
                          {" "}
                          <a className="small" href={r.personHref}>
                            Only this person<span className="visually-hidden">&apos;s rows</span>
                          </a>
                        </>
                      ) : null}
                    </td>
                    <td data-label="Before and after" className="audit-summary">
                      {r.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : view.empty ? (
          <p className="muted">{view.empty}</p>
        ) : null}
        {view.prevHref || view.nextHref ? (
          <nav className="cluster audit-pager" aria-label="Audit log pages">
            {view.prevHref ? (
              <a className="btn line sm" href={view.prevHref} rel="prev">
                Newer rows
              </a>
            ) : null}
            {view.nextHref ? (
              <a className="btn line sm" href={view.nextHref} rel="next">
                Older rows
              </a>
            ) : null}
          </nav>
        ) : null}
      </section>
    </div>
  );
}
