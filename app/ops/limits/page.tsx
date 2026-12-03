// /ops/limits, the operator console Limits tab (CR-01 task 63.1; CR1-R56.1, CR1-R56.5, CR1-R56.7, CR1-R55.2). A matrix of the
// draft and published plan versions and the 11 limit keys, each cell the value and whether it is hard or soft, with plain words
// on what each mode does and how each key is counted. Only a draft's limits can change: each draft has its own form below the
// matrix, posting to /api/ops/limits (src/ops/console-actions.ts). Data through the ap_ops pool only (plans). Logic in
// src/views/ops-limits.ts.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import { LIMIT_MAX_DIGITS } from "../../../src/ops/console-forms.ts";
import { logFailure } from "../../../src/web-log.ts";
import { firstParam } from "../../../src/views/ops-format.ts";
import { limitsView, MATRIX_NOTES, MODE_WORDS, type DraftLimitsForm, type LimitsView } from "../../../src/views/ops-limits.ts";
import { LoadFailed, Notices, OpsHead, TableRegion } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

type Search = { notice?: string | string[]; error?: string | string[] };

function DraftForm({ d }: { d: DraftLimitsForm }) {
  const hid = `limits-${d.id}-h`;
  return (
    <section className="card pad-lg stack" aria-labelledby={hid} data-plan-id={d.id}>
      <h2 id={hid}>Limits of {d.title}</h2>
      <p className="small muted">Leave a value blank to keep it as it is. A key with no value stays not limited.</p>
      <form method="post" action="/api/ops/limits" className="ops-limit-form">
        <input type="hidden" name="action" value="save" />
        <input type="hidden" name="planId" value={d.id} />
        {d.fields.map((f) => (
          <fieldset key={f.key} className="ops-limit-field" data-limit={f.key}>
            <legend>{f.label}</legend>
            <p className="small muted">
              {f.now} {f.counted}.
            </p>
            <div className="ops-limit-inputs">
              <div className="field">
                <label htmlFor={`${d.id}-${f.key}-value`}>Value</label>
                <input id={`${d.id}-${f.key}-value`} name={f.valueName} inputMode="numeric" pattern="[0-9]*" maxLength={LIMIT_MAX_DIGITS} defaultValue={f.value} />
              </div>
              <div className="field">
                <label htmlFor={`${d.id}-${f.key}-mode`}>Mode</label>
                <select id={`${d.id}-${f.key}-mode`} name={f.modeName} defaultValue={f.mode}>
                  <option value="hard">Hard: refused at the limit</option>
                  <option value="soft">Soft: allowed and recorded</option>
                </select>
              </div>
            </div>
          </fieldset>
        ))}
        <div className="ops-form-wide">
          <button type="submit" className="btn primary">
            Save the limits of {d.title}
          </button>
        </div>
      </form>
    </section>
  );
}

export default async function OpsLimitsPage({ searchParams }: { searchParams?: Promise<Search> }) {
  await requireOperator();
  const params = await searchParams;
  let view: LimitsView | null = null;
  try {
    view = limitsView(await (await opsReadStore()).plans(), { notice: firstParam(params?.notice), error: firstParam(params?.error) });
  } catch (e) {
    logFailure("/ops/limits", e);
  }
  return (
    <main className="ops-page">
      <OpsHead title="Limits" lede="What each plan version allows on each of the 11 limit keys, and whether reaching a limit refuses the action or only records it." />
      <section className="card pad stack" aria-labelledby="limit-modes-h">
        <h2 id="limit-modes-h">What the modes do</h2>
        <dl className="ops-facts ops-facts-wide">
          {MODE_WORDS.map((m) => (
            <div key={m.mode}>
              <dt>{m.label}</dt>
              <dd>{m.text}</dd>
            </div>
          ))}
        </dl>
        <ul className="small muted ops-notes">
          {MATRIX_NOTES.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </section>
      {view === null ? (
        <LoadFailed>The limits could not be read right now. Try again in a moment.</LoadFailed>
      ) : (
        <>
          <Notices notice={view.notice} error={view.error} />
          {view.empty ? (
            <p className="card pad tint-bg2">{view.empty}</p>
          ) : (
            <TableRegion label="Limits per plan version, scrollable">
              <table className="ops-table">
                <caption className="visually-hidden">The value and mode of each limit key for each draft and published plan version</caption>
                <thead>
                  <tr>
                    <th scope="col">Limit</th>
                    {view.columns.map((c) => (
                      <th key={c.id} scope="col">
                        {c.title}
                        <span className="ops-sub">
                          <span className={c.pill}>{c.stateLabel}</span>
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((r) => (
                    <tr key={r.key} data-limit={r.key}>
                      <th scope="row">
                        {r.label}
                        <span className="ops-sub small muted">{r.counted}</span>
                      </th>
                      {r.cells.map((c, i) => (
                        <td key={view.columns[i]?.id ?? i}>
                          {c.value}
                          {c.mode ? <span className="ops-sub small">{c.mode}</span> : null}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          )}
          {view.retiredNote ? <p className="small muted">{view.retiredNote}</p> : null}
          {view.noDrafts ? <p className="card pad tint-bg2">{view.noDrafts}</p> : null}
          {view.drafts.map((d) => (
            <DraftForm key={d.id} d={d} />
          ))}
        </>
      )}
    </main>
  );
}
