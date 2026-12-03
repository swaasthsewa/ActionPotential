// /ops/workspaces, the operator console Workspaces tab (CR-01 tasks 59.2, 62.1, 64.1, 65.1; CR1-R54.6, CR1-R55.4, CR1-R57.3,
// CR1-R58.3, CR1-P9). One row per workspace: name, plan version, members, this month's usage per key (against the plan's
// limit where it has one), storage, and the month's estimated AI cost, cost, plan price, revenue and margin, each labelled
// "Estimate"; then the per-plan rollup. Each row shows Sandbox mode or Live since, with the Go live checks, and offers Go live
// (every check met) or Return to sandbox, each with a required reason (CR-02 W2-J5, CR2-R30.1); and "Assign plan" and "Add
// service charge". Every action posts to
// /api/ops/workspaces (src/ops/console-actions.ts). Data from the ops_ definer functions and the platform tables through the
// ap_ops pool only, which return workspace-level fields and never a person's data. GET ?q= searches the names.
// Logic in src/views/ops-workspaces.ts; the maths in src/ops/costing.ts.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import { costingRates } from "../../../src/ops/unit-cost-rates.ts";
import { CHARGE_NOTE_MAX, QUANTITY_MAX } from "../../../src/ops/console-forms.ts";
import { aiCostRates, loadConfig } from "../../../src/platform/config/index.ts";
import { systemNow } from "../../../src/platform/clock/index.ts";
import { logFailure } from "../../../src/web-log.ts";
import { firstParam, utcDay, utcMonth } from "../../../src/views/ops-format.ts";
import { parseWorkspaceSearch, parseWorkspacesPage, SEARCH_MAX, USAGE_COLUMNS, workspacesView, type WorkspaceRowView, type WorkspacesView } from "../../../src/views/ops-workspaces.ts";
import { GO_LIVE_REASON_MAX } from "../../../src/ops/go-live.ts";
import { LoadFailed, Notices, OpsHead, TableRegion } from "../../../components/ops/ops-parts.tsx";
import { ResetLink } from "../../../components/admin/reset-link.tsx";

export const dynamic = "force-dynamic";

type Search = { page?: string | string[]; q?: string | string[]; notice?: string | string[]; error?: string | string[] };

const ACTION = "/api/ops/workspaces";

/** Go live or Return to sandbox, with the checks and a required reason (CR2-R30.1). */
function GoLiveAction({ w, q }: { w: WorkspaceRowView; q: string | null }) {
  const g = w.goLive;
  if (!g) return null;
  const label = g.action === "return_to_sandbox" ? "Return to sandbox" : g.action === "go_live" ? "Go live" : "Go live checks";
  return (
    <details className="ops-confirm" data-go-live-action={g.action ?? "none"}>
      <summary className="btn line sm">{label}</summary>
      <div className="card pad tint-bg2 ops-confirm-body">
        <ul className="ops-go-live-checks" aria-label={`Go live checks for ${w.name}`}>
          {g.checks.map((c) => (
            <li key={c.id} data-check={c.id} data-ok={c.ok ? "yes" : "no"}>
              <span className={`pill ${c.pill.tone}`}>{c.pill.text}</span> <strong>{c.label}.</strong> {c.words}
            </li>
          ))}
        </ul>
        <p className="small">{g.summary}</p>
        {g.action ? (
          <form method="post" action={ACTION}>
            <input type="hidden" name="action" value={g.action} />
            <input type="hidden" name="workspaceId" value={w.id} />
            {q ? <input type="hidden" name="q" value={q} /> : null}
            <div className="field">
              <label htmlFor={`reason-${w.id}`}>Reason (required)</label>
              <textarea id={`reason-${w.id}`} name="reason" rows={2} required maxLength={GO_LIVE_REASON_MAX} />
            </div>
            <p className="small muted">
              {g.action === "go_live"
                ? "The workspace leaves Sandbox mode at once. The owner sees the reason on Admin, and the change is audited."
                : "The workspace goes back to Sandbox mode at once: AI answers are simulated again. The owner sees the reason on Admin, and the change is audited."}
            </p>
            <button type="submit" className="btn primary sm">
              {label}
            </button>
          </form>
        ) : (
          <p className="small muted">{w.tag === "Demo copy" ? "A demo copy stays in Sandbox mode." : "Go live is offered when every check is met."}</p>
        )}
      </div>
    </details>
  );
}

function RowActions({ w, q }: { w: WorkspaceRowView; q: string | null }) {
  if (w.assignChoices === null || w.chargeChoices === null) return <span className="small muted">Demo copies get the Demo plan by themselves.</span>;
  return (
    <div className="ops-row-actions">
      {w.assignChoices.length > 0 ? (
        <details className="ops-confirm">
          <summary className="btn line sm">Assign plan</summary>
          <form method="post" action={ACTION} className="card pad tint-bg2 ops-confirm-body">
            <input type="hidden" name="action" value="assign" />
            <input type="hidden" name="workspaceId" value={w.id} />
            {q ? <input type="hidden" name="q" value={q} /> : null}
            <div className="field">
              <label htmlFor={`assign-${w.id}`}>Plan for {w.name}</label>
              <select id={`assign-${w.id}`} name="planId" required defaultValue="">
                <option value="" disabled>
                  Choose a published plan version
                </option>
                {w.assignChoices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <p className="small muted">The workspace gets this version's limits at once and keeps the version until you assign another.</p>
            <button type="submit" className="btn primary sm">
              Assign
            </button>
          </form>
        </details>
      ) : null}
      {w.chargeChoices.length > 0 ? (
        <details className="ops-confirm">
          <summary className="btn line sm">Add service charge</summary>
          <form method="post" action={ACTION} className="card pad tint-bg2 ops-confirm-body">
            <input type="hidden" name="action" value="add_charge" />
            <input type="hidden" name="workspaceId" value={w.id} />
            {q ? <input type="hidden" name="q" value={q} /> : null}
            <div className="field">
              <label htmlFor={`charge-${w.id}`}>Service charge for {w.name}</label>
              <select id={`charge-${w.id}`} name="chargeCode" required defaultValue="">
                <option value="" disabled>
                  Choose a published service charge
                </option>
                {w.chargeChoices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={`qty-${w.id}`}>Quantity</label>
              <input id={`qty-${w.id}`} name="quantity" type="number" min={1} max={QUANTITY_MAX} step={1} required defaultValue="1" />
            </div>
            <div className="field">
              <label htmlFor={`note-${w.id}`}>Note (optional)</label>
              <textarea id={`note-${w.id}`} name="note" rows={2} maxLength={CHARGE_NOTE_MAX} />
            </div>
            <p className="small muted">The price is copied from the catalogue now; a later price change does not touch it.</p>
            <button type="submit" className="btn primary sm">
              Add charge
            </button>
          </form>
        </details>
      ) : null}
      <details className="ops-confirm">
        <summary className="btn line sm">Make a reset link</summary>
        <form method="post" action={ACTION} className="card pad tint-bg2 ops-confirm-body">
          <input type="hidden" name="action" value="reset_link" />
          <input type="hidden" name="workspaceId" value={w.id} />
          {q ? <input type="hidden" name="q" value={q} /> : null}
          <div className="field">
            <label htmlFor={`reset-${w.id}`}>Owner's email for {w.name}</label>
            <input id={`reset-${w.id}`} name="email" type="email" autoComplete="off" required maxLength={254} />
          </div>
          <p className="small muted">Only for an owner who asked you, after you checked it is them. The link works once, for 30 minutes, and is shown once.</p>
          <button type="submit" className="btn primary sm">
            Make the link
          </button>
        </form>
      </details>
    </div>
  );
}

export default async function OpsWorkspacesPage({ searchParams }: { searchParams?: Promise<Search> }) {
  await requireOperator();
  const params = await searchParams;
  const page = parseWorkspacesPage(firstParam(params?.page));
  const search = parseWorkspaceSearch(firstParam(params?.q));
  const now = systemNow();
  const month = utcMonth(now);
  let view: WorkspacesView | null = null;
  try {
    const store = await opsReadStore();
    const [summary, usage, storage, ai, charges, plans, catalogue, unitCosts, goLive] = await Promise.all([
      store.workspaceSummary(),
      store.usage(month),
      store.storageBytes(),
      store.aiUsage(`${month}-01`, utcDay(now)),
      store.workspaceCharges(month),
      store.plans(),
      store.serviceCharges(),
      store.unitCosts(),
      store.goLiveFacts(),
    ]);
    view = workspacesView({
      summary,
      usage,
      storage,
      ai,
      charges,
      plans,
      catalogue,
      goLive,
      rates: costingRates(unitCosts, aiCostRates(loadConfig())),
      month,
      page,
      search,
      query: { notice: firstParam(params?.notice), error: firstParam(params?.error) },
    });
  } catch (e) {
    logFailure("/ops/workspaces", e);
  }
  return (
    <main className="ops-page">
      <OpsHead
        title="Workspaces"
        lede="Every workspace on this site with its plan, Go live status, members, this month's usage and storage, and the month's estimated cost, revenue and margin. No person's data is shown here."
      />
      <form method="get" action="/ops/workspaces" className="ops-filters card pad" aria-label="Search the workspaces">
        <div className="field">
          <label htmlFor="ws-q">Workspace name contains</label>
          <input id="ws-q" name="q" type="search" maxLength={SEARCH_MAX} defaultValue={view?.q ?? ""} />
        </div>
        <div className="cluster ops-filter-actions">
          <button type="submit" className="btn primary">
            Search
          </button>
          {view?.q ? (
            <a className="btn line" href="/ops/workspaces">
              Every workspace
            </a>
          ) : null}
        </div>
      </form>
      {view === null ? (
        <LoadFailed>The workspaces could not be read right now. Try again in a moment.</LoadFailed>
      ) : (
        <>
          <Notices notice={view.notice} error={view.error} />
          <ResetLink />
          <p role="status">{view.sentence}</p>
          {view.empty ? (
            <p className="card pad tint-bg2">{view.empty}</p>
          ) : (
            <TableRegion label="Workspaces, scrollable">
              <table className="ops-table ops-table-wide">
                <caption className="visually-hidden">One row per workspace, usage and estimates for {view.month}</caption>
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
                      AI cost this month ({view.label})
                    </th>
                    <th scope="col" className="num">
                      Cost this month ({view.label})
                    </th>
                    <th scope="col">Plan price</th>
                    <th scope="col" className="num">
                      Revenue ({view.label})
                    </th>
                    <th scope="col" className="num">
                      Margin ({view.label})
                    </th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((w) => (
                    <tr key={w.id} data-workspace={w.id}>
                      <th scope="row">
                        {w.name}
                        {w.tag ? <span className="ops-sub small muted">{w.tag}</span> : null}
                        {w.goLive ? (
                          <span className="ops-sub small" data-cell="go-live">
                            {w.goLive.status}
                          </span>
                        ) : null}
                      </th>
                      <td data-cell="plan">
                        {w.plan}
                        {w.planCode ? <span className="ops-sub small muted mono">{w.planCode}</span> : null}
                      </td>
                      <td className="num mono">{w.members}</td>
                      {USAGE_COLUMNS.map((c) => (
                        <td key={c.key} className="num mono">
                          {w.usage[c.key]}
                        </td>
                      ))}
                      <td className="num mono">{w.storage}</td>
                      <td className="num mono">{w.aiCost}</td>
                      <td className="num mono" data-cell="cost">
                        {w.cost}
                      </td>
                      <td data-cell="price">{w.price}</td>
                      <td className="num mono" data-cell="revenue">
                        {w.revenue}
                        {w.charges.map((c, i) => (
                          <span key={`${i}-${c}`} className="ops-sub small muted">
                            {c}
                          </span>
                        ))}
                      </td>
                      <td className="num mono" data-cell="margin">
                        {w.margin}
                        {w.revenueNote ? <span className="ops-sub small muted ops-note-cell">{w.revenueNote}</span> : null}
                      </td>
                      <td>
                        <div className="ops-row-actions">
                          <GoLiveAction w={w} q={view.q} />
                          <RowActions w={w} q={view.q} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          )}
          {view.noPlanToAssign ? <p className="small muted">{view.noPlanToAssign}</p> : null}
          {view.noChargeToAdd ? <p className="small muted">{view.noChargeToAdd}</p> : null}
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

          <section className="card pad-lg stack" aria-labelledby="ws-costing-h">
            <h2 id="ws-costing-h">Costing per plan, {view.month}</h2>
            <p className="small muted">Every workspace on this site, whatever the search. Each figure is an {view.label.toLowerCase()}.</p>
            <div className="ops-kpis">
              <div className="kpi card pad">
                <span className="kpi-value ops-kpi-text" data-total="cost">
                  {view.totals.cost}
                </span>
                <span className="kpi-label">Cost, all workspaces ({view.label})</span>
              </div>
              <div className="kpi card pad">
                <span className="kpi-value ops-kpi-text" data-total="revenue">
                  {view.totals.revenue}
                </span>
                <span className="kpi-label">Revenue, all workspaces ({view.label})</span>
              </div>
              <div className="kpi card pad">
                <span className="kpi-value ops-kpi-text" data-total="margin">
                  {view.totals.margin}
                </span>
                <span className="kpi-label">Margin, all workspaces ({view.label})</span>
              </div>
            </div>
            <TableRegion label="Costing per plan, scrollable">
              <table className="ops-table">
                <caption className="visually-hidden">Per plan: workspaces, revenue from plan prices and service charges, cost and margin, each an estimate</caption>
                <thead>
                  <tr>
                    <th scope="col">Plan</th>
                    <th scope="col" className="num">
                      Workspaces
                    </th>
                    <th scope="col" className="num">
                      Plan prices ({view.label})
                    </th>
                    <th scope="col" className="num">
                      Service charges ({view.label})
                    </th>
                    <th scope="col" className="num">
                      Revenue ({view.label})
                    </th>
                    <th scope="col" className="num">
                      Cost ({view.label})
                    </th>
                    <th scope="col" className="num">
                      Margin ({view.label})
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {view.rollup.map((r) => (
                    <tr key={r.key} data-rollup={r.key}>
                      <th scope="row">{r.label}</th>
                      <td className="num mono">{r.workspaces}</td>
                      <td className="num mono">{r.planRevenue}</td>
                      <td className="num mono">{r.chargeRevenue}</td>
                      <td className="num mono">{r.revenue}</td>
                      <td className="num mono">{r.cost}</td>
                      <td className="num mono">{r.margin}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
            <ul className="small muted ops-notes">
              {view.costNotes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </section>
        </>
      )}
    </main>
  );
}
