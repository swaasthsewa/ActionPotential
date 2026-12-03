// /ops/health, the operator console Health tab (CR-01 task 59.1; CR1-R54.1, CR-O02). The Web, Worker and Scheduler
// heartbeats (newest per process: up or down, age, instance, commit), the database status, the deployed commits and the
// uptime of the last 24 hours, from process_heartbeats through the ap_ops pool only. Logic in src/views/ops-health.ts.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import type { OpsHeartbeat } from "../../../src/ops/pg-store.ts";
import { loadConfig } from "../../../src/platform/config/index.ts";
import { systemNow } from "../../../src/platform/clock/index.ts";
import { logFailure } from "../../../src/web-log.ts";
import { healthView, UPTIME_WINDOW_MS } from "../../../src/views/ops-health.ts";
import { OpsHead, StatusPill, TableRegion } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

export default async function OpsHealthPage() {
  await requireOperator();
  const now = systemNow();
  let rows: OpsHeartbeat[] | null = null;
  try {
    rows = await (await opsReadStore()).heartbeats(new Date(now.getTime() - UPTIME_WINDOW_MS));
  } catch (e) {
    logFailure("/ops/health heartbeats", e);
  }
  const view = healthView(rows, loadConfig().get("APP_COMMIT"), now);
  return (
    <main className="ops-page">
      <OpsHead title="Health" lede="Whether the Web, Worker and Scheduler are running, the database, the deployed commit and the last 24 hours of uptime." />
      <p role="status">{view.sentence}</p>
      <p className="small muted">
        Checked <time dateTime={view.checkedAtIso}>{view.checkedAt}</time>. A process is up while its newest heartbeat is under 90 seconds old; each
        writes one every 30 seconds.
      </p>

      <section className="card pad-lg stack" aria-labelledby="ops-processes-h">
        <h2 id="ops-processes-h">Processes</h2>
        <TableRegion label="Processes, scrollable">
          <table className="ops-table">
            <caption className="visually-hidden">Newest heartbeat and uptime of each process</caption>
            <thead>
              <tr>
                <th scope="col">Process</th>
                <th scope="col">Status</th>
                <th scope="col">Last heartbeat</th>
                <th scope="col">Instance</th>
                <th scope="col">Commit</th>
                <th scope="col">Uptime, last 24 hours</th>
              </tr>
            </thead>
            <tbody>
              {view.processes.map((p) => (
                <tr key={p.process} data-process={p.process} data-status={p.status}>
                  <th scope="row">{p.label}</th>
                  <td>
                    <StatusPill ok={p.status === "up"}>{p.statusText}</StatusPill>
                  </td>
                  <td>
                    {p.atIso ? <time dateTime={p.atIso}>{p.age}</time> : p.age}
                    {p.at ? <span className="ops-sub small muted">{p.at}</span> : null}
                  </td>
                  <td className="mono">
                    {p.instance}
                    <span className="ops-sub small muted">{p.running}</span>
                  </td>
                  <td className="mono">{p.commit}</td>
                  <td>
                    <strong>{p.uptime}</strong>
                    <span className="ops-sub small muted">{p.uptimeDetail}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      </section>

      <section className="card pad-lg stack" aria-labelledby="ops-db-h">
        <h2 id="ops-db-h">Database</h2>
        <p>
          <StatusPill ok={view.database.up}>{view.database.up ? "Up" : "Not reachable"}</StatusPill>
        </p>
        <p>{view.database.text}</p>
      </section>

      <section className="card pad-lg stack" aria-labelledby="ops-deploy-h">
        <h2 id="ops-deploy-h">Last deploy</h2>
        <p>
          This Web process runs commit <code className="mono">{view.appCommit}</code> (APP_COMMIT).
        </p>
        {view.commitMismatch ? <p className="card pad tint-sun">{view.commitMismatch}</p> : null}
        {view.commitsEmpty ? (
          <p className="muted">{view.commitsEmpty}</p>
        ) : (
          <TableRegion label="Commits seen in heartbeats, scrollable">
            <table className="ops-table">
              <caption className="visually-hidden">Commits the heartbeats of the last 24 hours report, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Commit</th>
                  <th scope="col">Processes</th>
                  <th scope="col">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {view.commits.map((c) => (
                  <tr key={c.commit}>
                    <th scope="row" className="mono">
                      {c.commit}
                    </th>
                    <td>{c.processes}</td>
                    <td>
                      <time dateTime={c.lastSeenIso}>{c.lastSeen}</time>
                    </td>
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
