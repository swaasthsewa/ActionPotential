// /ops/unit-costs, the operator console Unit costs tab (CR-01 task 64.1; CR1-R57.1, CR1-R57.3). Every rate by key and model
// with its effective date and whether it is in force this month, which source the AI rates come from, and "Add a rate"
// posting to /api/ops/unit-costs (src/ops/console-actions.ts). Rates are never edited: a new rate is a new row with a later
// effective date. Data through the ap_ops pool only (unit_costs). Logic in src/views/ops-unit-costs.ts.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import { MODEL_MAX } from "../../../src/ops/console-forms.ts";
import { aiCostRates, loadConfig } from "../../../src/platform/config/index.ts";
import { systemNow } from "../../../src/platform/clock/index.ts";
import { logFailure } from "../../../src/web-log.ts";
import { firstParam, utcMonth } from "../../../src/views/ops-format.ts";
import { KEY_CHOICES, SHARING_CHOICES, unitCostsView, type UnitCostsView } from "../../../src/views/ops-unit-costs.ts";
import { LoadFailed, Notices, OpsHead, TableRegion } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

type Search = { notice?: string | string[]; error?: string | string[] };

export default async function OpsUnitCostsPage({ searchParams }: { searchParams?: Promise<Search> }) {
  await requireOperator();
  const params = await searchParams;
  const month = utcMonth(systemNow());
  let view: UnitCostsView | null = null;
  try {
    view = unitCostsView(await (await opsReadStore()).unitCosts(), aiCostRates(loadConfig()), month, { notice: firstParam(params?.notice), error: firstParam(params?.error) });
  } catch (e) {
    logFailure("/ops/unit-costs", e);
  }
  return (
    <main className="ops-page">
      <OpsHead
        title="Unit costs"
        lede="The rupee rates the cost estimates use: AI per 1,000 input and output tokens per model, storage per GB-month, and the fixed monthly cost of the stack with how it is shared."
      />
      {view === null ? (
        <LoadFailed>The unit costs could not be read right now. Try again in a moment.</LoadFailed>
      ) : (
        <>
          <Notices notice={view.notice} error={view.error} />
          <p role="status">
            Rates in force for {view.month}, in UTC. {view.aiSource}
          </p>
          {view.empty ? <p className="card pad tint-bg2">{view.empty}</p> : null}
          {view.groups.map((g) => (
            <section key={g.id} className="card pad-lg stack" aria-labelledby={`uc-${g.id}-h`} data-unit-cost={g.key}>
              <h2 id={`uc-${g.id}-h`}>
                {g.label}
                {g.model ? <span className="ops-sub mono small">{g.model}</span> : null}
              </h2>
              <TableRegion label={`${g.label}${g.model ? ` for ${g.model}` : ""}, scrollable`}>
                <table className="ops-table">
                  <caption className="visually-hidden">Each rate with its effective date, newest first</caption>
                  <thead>
                    <tr>
                      <th scope="col">Effective from</th>
                      <th scope="col" className="num">
                        Rate
                      </th>
                      {g.key === "fixed_monthly" ? <th scope="col">Sharing</th> : null}
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map((r) => (
                      <tr key={r.id} data-status={r.status}>
                        <th scope="row">
                          <time dateTime={r.effectiveFrom}>{r.effectiveWords}</time>
                        </th>
                        <td className="num mono">{r.value}</td>
                        {g.key === "fixed_monthly" ? <td>{r.sharing}</td> : null}
                        <td>{r.status === "in_force" ? <span className="pill leaf">{r.statusText}</span> : r.statusText}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableRegion>
            </section>
          ))}
          <section className="card pad-lg stack" aria-labelledby="uc-add-h">
            <h2 id="uc-add-h">Add a rate</h2>
            <p className="small muted">
              A rate applies from its effective date until a later one for the same key and model. For a month, storage and the fixed cost use the rate in force on its last
              day; AI uses the rate in force on each day of use.
            </p>
            <form method="post" action="/api/ops/unit-costs" className="ops-form">
              <input type="hidden" name="action" value="add" />
              <div className="field">
                <label htmlFor="uc-key">Rate for</label>
                <select id="uc-key" name="key" required defaultValue="">
                  <option value="" disabled>
                    Choose what the rate is for
                  </option>
                  {KEY_CHOICES.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="uc-model">Model id, for AI rates only</label>
                <input id="uc-model" name="model" maxLength={MODEL_MAX} autoComplete="off" aria-describedby="uc-model-hint" />
                <p id="uc-model-hint" className="small muted">
                  The model id as the AI usage records it. Leave it blank for storage and the fixed cost.
                </p>
              </div>
              <div className="field">
                <label htmlFor="uc-value">Rate in rupees</label>
                <input id="uc-value" name="value" required inputMode="decimal" pattern="[0-9]{1,10}([.][0-9]{1,4})?" aria-describedby="uc-value-hint" />
                <p id="uc-value-hint" className="small muted">
                  Up to 4 decimals, for example 0.025. No commas.
                </p>
              </div>
              <div className="field">
                <label htmlFor="uc-day">Effective from (UTC day)</label>
                <input id="uc-day" name="effectiveFrom" type="date" required defaultValue={view.defaultDay} />
              </div>
              <div className="field">
                <label htmlFor="uc-sharing">Sharing, for the fixed monthly cost only</label>
                <select id="uc-sharing" name="sharing" defaultValue="">
                  <option value="">Not shared (every other rate)</option>
                  {SHARING_CHOICES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="ops-form-wide">
                <button type="submit" className="btn primary">
                  Add rate
                </button>
              </div>
            </form>
          </section>
        </>
      )}
    </main>
  );
}
