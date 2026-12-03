// /ops/audit, the operator console Operator audit tab (CR-01 task 59.2; CR1-R54.7, CR1-R53.5). The ops_audit rows newest
// first, 50 a page, with GET filters by operator, action and UTC date range. Reads ops_audit and operators (platform tables)
// through the ap_ops pool only. Invalid filter values are dropped with fixed messages. Logic in src/views/ops-audit.ts.
// CR2-R16.1: the Phase M actions (plans, service charges, unit costs, plan requests) have words and named targets, and money
// in a summary reads in ₹.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import type { OpsAuditRow } from "../../../src/ops/pg-store.ts";
import { logFailure } from "../../../src/web-log.ts";
import { flatParams } from "../../../src/views/ops-format.ts";
import { opsAuditStoreQuery, opsAuditView, parseOpsAuditQuery, OPS_AUDIT_PATH } from "../../../src/views/ops-audit.ts";
import { OpsHead, TableRegion } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

type Search = Record<string, string | string[] | undefined>;

export default async function OpsAuditPage({ searchParams }: { searchParams?: Promise<Search> }) {
  await requireOperator();
  const filters = parseOpsAuditQuery(flatParams(await searchParams));
  let page: { rows: OpsAuditRow[]; hasMore: boolean } | null = null;
  let choices: { operators: { id: string; email: string }[]; actions: string[] } | null = null;
  try {
    const store = await opsReadStore();
    [page, choices] = await Promise.all([store.auditPage(opsAuditStoreQuery(filters)), store.auditChoices()]);
  } catch (e) {
    logFailure("/ops/audit", e);
  }
  const view = opsAuditView(page, choices, filters);
  return (
    <main className="ops-page">
      <OpsHead title="Operator audit" lede="Every operator action, newest first: sign-ins and sign-outs, operator set-up, demo purges, plans, service charges, unit costs and plan requests. The rows cannot be changed or deleted." />
      <form method="get" action={OPS_AUDIT_PATH} className="ops-filters card pad" aria-label="Filter the operator audit">
        <div className="field">
          <label htmlFor="audit-operator">Operator</label>
          <select id="audit-operator" name="operator" defaultValue={view.filters.operator ?? ""}>
            {view.operatorChoices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="audit-action">Action</label>
          <select id="audit-action" name="action" defaultValue={view.filters.action ?? ""}>
            {view.actionChoices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="audit-from">From (UTC day)</label>
          <input id="audit-from" name="from" type="date" defaultValue={view.filters.from ?? ""} />
        </div>
        <div className="field">
          <label htmlFor="audit-to">To (UTC day)</label>
          <input id="audit-to" name="to" type="date" defaultValue={view.filters.to ?? ""} />
        </div>
        <div className="cluster ops-filter-actions">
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
      {view.errors.length > 0 ? (
        <div role="alert" className="card pad tint-sun stack tight">
          {view.errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      ) : null}
      <p role={page === null ? "alert" : "status"}>{view.sentence}</p>
      {view.rows.length > 0 ? (
        <TableRegion label="Operator audit rows, scrollable">
          <table className="ops-table">
            <caption className="visually-hidden">Operator audit rows, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Operator</th>
                <th scope="col">Action</th>
                <th scope="col">Target</th>
                <th scope="col">Before and after</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((r) => (
                <tr key={r.id} data-action={r.code}>
                  <td>
                    <time dateTime={r.atIso}>{r.at}</time>
                  </td>
                  <td className="ops-wrap">{r.operator}</td>
                  <th scope="row">
                    {r.action}
                    <code className="ops-sub mono small muted">{r.code}</code>
                  </th>
                  <td>
                    {r.target}
                    {r.targetRef ? <span className="ops-sub mono small muted">{r.targetRef}</span> : null}
                  </td>
                  <td className="ops-wrap">{r.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      ) : null}
      {view.prevHref || view.nextHref ? (
        <nav className="cluster ops-pager" aria-label="Operator audit pages">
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
    </main>
  );
}
