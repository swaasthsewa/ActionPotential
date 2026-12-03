// /ops/jobs, the operator console Jobs tab (CR-01 task 59.1; CR1-R54.2). Job counts by kind and state, the age of the oldest
// pending job, and the failures of the last 24 hours by error code only (ops_job_stats never returns an error text or a
// payload), through the ap_ops pool only. Logic in src/views/ops-jobs.ts.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import type { OpsJobStat } from "../../../src/ops/pg-store.ts";
import { logFailure } from "../../../src/web-log.ts";
import { JOB_STATES, jobsView, STATE_WORDS } from "../../../src/views/ops-jobs.ts";
import { LoadFailed, OpsHead, TableRegion } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

export default async function OpsJobsPage() {
  await requireOperator();
  let stats: OpsJobStat[] | null = null;
  try {
    stats = await (await opsReadStore()).jobStats();
  } catch (e) {
    logFailure("/ops/jobs stats", e);
  }
  const head = <OpsHead title="Jobs" lede="The job queue across every workspace: counts by kind and state, the oldest pending job and the failures of the last 24 hours." />;
  if (stats === null) {
    return (
      <main className="ops-page">
        {head}
        <LoadFailed>The job figures could not be read right now. Try again in a moment.</LoadFailed>
      </main>
    );
  }
  const view = jobsView(stats);
  return (
    <main className="ops-page">
      {head}
      <div className="ops-kpis">
        <div className="kpi card pad">
          <span className="kpi-value">{view.totals.queued}</span>
          <span className="kpi-label">Pending jobs</span>
        </div>
        <div className="kpi card pad">
          <span className="kpi-value ops-kpi-text">{view.oldestPending}</span>
          <span className="kpi-label">
            Oldest pending job{view.oldestPendingKind ? <span className="mono"> ({view.oldestPendingKind})</span> : null}
          </span>
        </div>
        <div className="kpi card pad">
          <span className="kpi-value">{view.failuresTotal}</span>
          <span className="kpi-label">Failures in the last 24 hours</span>
        </div>
      </div>

      <section className="card pad-lg stack" aria-labelledby="ops-kinds-h">
        <h2 id="ops-kinds-h">By kind and state</h2>
        {view.kindsEmpty ? (
          <p className="muted">{view.kindsEmpty}</p>
        ) : (
          <TableRegion label="Jobs by kind and state, scrollable">
            <table className="ops-table">
              <caption className="visually-hidden">Number of jobs of each kind in each state</caption>
              <thead>
                <tr>
                  <th scope="col">Kind</th>
                  {JOB_STATES.map((s) => (
                    <th key={s} scope="col" className="num">
                      {STATE_WORDS[s]}
                    </th>
                  ))}
                  <th scope="col">Oldest pending</th>
                </tr>
              </thead>
              <tbody>
                {view.kinds.map((k) => (
                  <tr key={k.kind} data-kind={k.kind}>
                    <th scope="row" className="mono">
                      {k.kind}
                    </th>
                    {JOB_STATES.map((s) => (
                      <td key={s} className="num mono">
                        {k.counts[s]}
                      </td>
                    ))}
                    <td>{k.oldestPending}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
      </section>

      <section className="card pad-lg stack" aria-labelledby="ops-failures-h">
        <h2 id="ops-failures-h">Failures in the last 24 hours</h2>
        <p className="small muted">Only the error code is shown. The error text and the job payload stay in the database.</p>
        {view.failuresEmpty ? (
          <p className="muted">{view.failuresEmpty}</p>
        ) : (
          <TableRegion label="Failures by error code, scrollable">
            <table className="ops-table">
              <caption className="visually-hidden">Jobs that failed in the last 24 hours, by kind and error code, most first</caption>
              <thead>
                <tr>
                  <th scope="col">Kind</th>
                  <th scope="col">Error code</th>
                  <th scope="col" className="num">
                    Failures
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.failures.map((f) => (
                  <tr key={`${f.kind}:${f.code}`}>
                    <th scope="row" className="mono">
                      {f.kind}
                    </th>
                    <td className="mono">{f.code}</td>
                    <td className="num mono">{f.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
      </section>
    </main>
  );
}
