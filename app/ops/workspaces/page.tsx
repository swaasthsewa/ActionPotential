// /ops/workspaces, the operator console Workspaces tab (CR-01 task 59.2; CR1-R54.6, CR1-P9). One row per workspace: name,
// plan, members, this month's usage per key, storage, the estimated AI cost this month, the plan price and the margin. Data
// from the ops_ definer functions through the ap_ops pool only, which return workspace-level fields and never a person's
// data. "Assign plan" and "Add service charge" come with plans (tasks 62.1 and 65.1) and are not offered yet.
// Logic in src/views/ops-workspaces.ts.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import { aiCostRates, loadConfig } from "../../../src/platform/config/index.ts";
import { systemNow } from "../../../src/platform/clock/index.ts";
import { logFailure } from "../../../src/web-log.ts";
import { firstParam, utcDay, utcMonth } from "../../../src/views/ops-format.ts";
import { parseWorkspacesPage, USAGE_COLUMNS, workspacesView, type WorkspacesView } from "../../../src/views/ops-workspaces.ts";
import { LoadFailed, OpsHead, TableRegion } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

type Search = { page?: string | string[] };

export default async function OpsWorkspacesPage({ searchParams }: { searchParams?: Promise<Search> }) {
  await requireOperator();
  const page = parseWorkspacesPage(firstParam((await searchParams)?.page));
  const now = systemNow();
  const month = utcMonth(now);
  let view: WorkspacesView | null = null;
  try {
    const store = await opsReadStore();
    const [summary, usage, storage, ai] = await Promise.all([store.workspaceSummary(), store.usage(month), store.storageBytes(), store.aiUsage(`${month}-01`, utcDay(now))]);
    view = workspacesView({ summary, usage, storage, ai, rates: aiCostRates(loadConfig()), month, page });
  } catch (e) {
    logFailure("/ops/workspaces", e);
  }
  return (
    <main className="ops-page">
      <OpsHead title="Workspaces" lede="Every workspace on this site with its plan, members, this month's usage, storage and estimated AI cost. No person's data is shown here." />
      {view === null ? (
        <LoadFailed>The workspaces could not be read right now. Try again in a moment.</LoadFailed>
      ) : (
        <>
          <p role="status">{view.sentence}</p>
          {view.empty ? (
            <p className="card pad tint-bg2">{view.empty}</p>
          ) : (
            <TableRegion label="Workspaces, scrollable">
              <table className="ops-table ops-table-wide">
                <caption className="visually-hidden">One row per workspace, usage for {view.month}</caption>
                <thead>
                  <tr>
                    <th scope="col">Workspace</th>
                    <th scope="col">Plan</th>
                    <th scope="col" className="num">
                      Members
                    </th>
                    {USAGE_COLUMNS.map((c) => (
                      <th key={c.key} scope="col" className="num">
                        {c.label}
                      </th>
                    ))}
                    <th scope="col" className="num">
                      Storage
                    </th>
                    <th scope="col" className="num">
                      AI cost this month (estimate)
                    </th>
                    <th scope="col">Plan price</th>
                    <th scope="col">Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((w) => (
                    <tr key={w.id} data-workspace={w.id}>
                      <th scope="row">
                        {w.name}
                        {w.tag ? <span className="ops-sub small muted">{w.tag}</span> : null}
                      </th>
                      <td>{w.plan}</td>
                      <td className="num mono">{w.members}</td>
                      {USAGE_COLUMNS.map((c) => (
                        <td key={c.key} className="num mono">
                          {w.usage[c.key]}
                        </td>
                      ))}
                      <td className="num mono">{w.storage}</td>
                      <td className="num mono">{w.aiCost}</td>
                      <td>{w.price}</td>
                      <td>{w.margin}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          )}
          <p className="small muted">{view.costNote}</p>
          {view.prevHref || view.nextHref ? (
            <nav className="cluster ops-pager" aria-label="Workspace pages">
              {view.prevHref ? (
                <a className="btn line sm" href={view.prevHref} rel="prev">
                  Previous page
                </a>
              ) : null}
              {view.nextHref ? (
                <a className="btn line sm" href={view.nextHref} rel="next">
                  Next page
                </a>
              ) : null}
            </nav>
          ) : null}
        </>
      )}
    </main>
  );
}
