// /ops/ai-spend, the operator console AI spend tab (CR-01 task 59.1; CR1-R54.3). Tokens and the estimated cost by day, by
// purpose and model, and per workspace, for every workspace together, with the daily ceiling AI_DAILY_TOKEN_BUDGET. The window
// is GET ?from=&to= (UTC days), the last 30 days by default; a refused window shows one fixed message and the default. Data
// from ops_ai_usage, ops_workspace_summary and unit_costs through the ap_ops pool only; the rates are those of the Unit costs
// tab, or the config's while it has no AI rate (src/ops/unit-cost-rates.ts). Logic in src/views/ops-ai-spend.ts.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import { aiCostRates, loadConfig } from "../../../src/platform/config/index.ts";
import { systemNow } from "../../../src/platform/clock/index.ts";
import { logFailure } from "../../../src/web-log.ts";
import { costingRates } from "../../../src/ops/unit-cost-rates.ts";
import { flatParams } from "../../../src/views/ops-format.ts";
import { aiSpendView, parseAiSpendWindow, type AiSpendView, type SpendCells } from "../../../src/views/ops-ai-spend.ts";
import { LoadFailed, OpsHead, TableRegion } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

type Search = Record<string, string | string[] | undefined>;

function SpendCellsTd({ c }: { c: SpendCells }) {
  return (
    <>
      <td className="num mono">{c.calls}</td>
      <td className="num mono">{c.input}</td>
      <td className="num mono">{c.output}</td>
      <td className="num mono">{c.cost}</td>
    </>
  );
}

function SpendHeads() {
  return (
    <>
      <th scope="col" className="num">
        Calls
      </th>
      <th scope="col" className="num">
        Input tokens
      </th>
      <th scope="col" className="num">
        Output tokens
      </th>
      <th scope="col" className="num">
        Cost (estimate)
      </th>
    </>
  );
}

export default async function OpsAiSpendPage({ searchParams }: { searchParams?: Promise<Search> }) {
  await requireOperator();
  const config = loadConfig();
  const window = parseAiSpendWindow(flatParams(await searchParams), systemNow());
  let view: AiSpendView | null = null;
  try {
    const store = await opsReadStore();
    const [rows, workspaces, unitCosts] = await Promise.all([store.aiUsage(window.from, window.to), store.workspaceSummary(), store.unitCosts()]);
    view = aiSpendView(rows, workspaces, window, costingRates(unitCosts, aiCostRates(config)), config.get("AI_DAILY_TOKEN_BUDGET"));
  } catch (e) {
    logFailure("/ops/ai-spend", e);
  }
  return (
    <main className="ops-page">
      <OpsHead title="AI spend" lede="Tokens and the estimated cost of AI calls across every workspace, by day, by purpose and model, and per workspace." />
      <form method="get" action="/ops/ai-spend" className="ops-filters card pad" aria-label="Choose the days">
        <div className="field">
          <label htmlFor="spend-from">From (UTC day)</label>
          <input id="spend-from" name="from" type="date" defaultValue={window.from} required />
        </div>
        <div className="field">
          <label htmlFor="spend-to">To (UTC day)</label>
          <input id="spend-to" name="to" type="date" defaultValue={window.to} required />
        </div>
        <div className="cluster ops-filter-actions">
          <button type="submit" className="btn primary">
            Show these days
          </button>
          {window.isDefault ? null : (
            <a className="btn line" href="/ops/ai-spend">
              Last 30 days
            </a>
          )}
        </div>
      </form>
      {view?.error ? (
        <p role="alert" className="card pad tint-sun">
          {view.error}
        </p>
      ) : null}
      {view === null ? (
        <LoadFailed>The AI spend could not be read right now. Try again in a moment.</LoadFailed>
      ) : (
        <>
          <p role="status">Showing {view.windowText}, days in UTC.</p>
          <div className="ops-kpis">
            <div className="kpi card pad">
              <span className="kpi-value">{view.totals.tokens}</span>
              <span className="kpi-label">Tokens, all workspaces</span>
            </div>
            <div className="kpi card pad">
              <span className="kpi-value">{view.totals.cost}</span>
              <span className="kpi-label">Cost (estimate), all workspaces</span>
            </div>
            <div className="kpi card pad">
              <span className="kpi-value">{view.ceiling}</span>
              <span className="kpi-label">Daily ceiling, tokens per workspace</span>
            </div>
          </div>
          <p className="small muted">{view.ceilingNote}</p>
          <p className="small muted">{view.costNote}</p>

          {view.empty ? (
            <p className="card pad tint-bg2">{view.empty}</p>
          ) : (
            <>
              <section className="card pad-lg stack" aria-labelledby="spend-day-h">
                <h2 id="spend-day-h">By day</h2>
                <TableRegion label="AI spend by day, scrollable">
                  <table className="ops-table">
                    <caption className="visually-hidden">Tokens and estimated cost per UTC day, newest first, days with calls only</caption>
                    <thead>
                      <tr>
                        <th scope="col">Day</th>
                        <SpendHeads />
                      </tr>
                    </thead>
                    <tbody>
                      {view.byDay.map((d) => (
                        <tr key={d.day} data-day={d.day}>
                          <th scope="row">
                            <time dateTime={d.day}>{d.label}</time>
                          </th>
                          <SpendCellsTd c={d} />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableRegion>
              </section>

              <section className="card pad-lg stack" aria-labelledby="spend-purpose-h">
                <h2 id="spend-purpose-h">By purpose and model</h2>
                <TableRegion label="AI spend by purpose and model, scrollable">
                  <table className="ops-table">
                    <caption className="visually-hidden">Tokens and estimated cost per AI purpose and model, most tokens first</caption>
                    <thead>
                      <tr>
                        <th scope="col">Purpose</th>
                        <th scope="col">Model</th>
                        <SpendHeads />
                      </tr>
                    </thead>
                    <tbody>
                      {view.byPurpose.map((p) => (
                        <tr key={p.key}>
                          <th scope="row">{p.purpose}</th>
                          <td className="mono">{p.model}</td>
                          <SpendCellsTd c={p} />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableRegion>
              </section>

              <section className="card pad-lg stack" aria-labelledby="spend-ws-h">
                <h2 id="spend-ws-h">Per workspace</h2>
                <TableRegion label="AI spend per workspace, scrollable">
                  <table className="ops-table">
                    <caption className="visually-hidden">Tokens and estimated cost per workspace, most tokens first, with the busiest day against the ceiling</caption>
                    <thead>
                      <tr>
                        <th scope="col">Workspace</th>
                        <SpendHeads />
                        <th scope="col">Busiest day</th>
                      </tr>
                    </thead>
                    <tbody>
                      {view.byWorkspace.map((w) => (
                        <tr key={w.id} data-at-ceiling={w.atCeiling ? "true" : undefined}>
                          <th scope="row">
                            {w.name}
                            {w.tag ? <span className="ops-sub small muted">{w.tag}</span> : null}
                          </th>
                          <SpendCellsTd c={w} />
                          <td>{w.busiestDay}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableRegion>
              </section>
            </>
          )}
        </>
      )}
    </main>
  );
}
