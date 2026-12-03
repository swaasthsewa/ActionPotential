// /ops/demo-copies, the operator console Demo copies tab (CR-01 task 59.1; CR1-R54.4). The number of demo copies, the age of
// the oldest and the database size they use (ops_demo_stats, through the ap_ops pool only), and "Run demo purge now", which
// posts to /api/ops/demo-purge (src/ops/demo-purge.ts). The notice or error after it is a fixed code mapped to fixed text in
// src/views/ops-demo.ts.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import type { OpsDemoStats } from "../../../src/ops/pg-store.ts";
import { logFailure } from "../../../src/web-log.ts";
import { firstParam } from "../../../src/views/ops-format.ts";
import { DEMO_STATS_FAILED, demoErrorText, demoNoticeText, demoView } from "../../../src/views/ops-demo.ts";
import { LoadFailed, OpsHead } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

type Search = { notice?: string | string[]; error?: string | string[] };

export default async function OpsDemoCopiesPage({ searchParams }: { searchParams?: Promise<Search> }) {
  await requireOperator();
  const params = await searchParams;
  const notice = demoNoticeText(firstParam(params?.notice));
  const error = demoErrorText(firstParam(params?.error));
  let stats: OpsDemoStats | null = null;
  try {
    stats = await (await opsReadStore()).demoStats();
  } catch (e) {
    logFailure("/ops/demo-copies stats", e);
  }
  const view = stats ? demoView(stats) : null;
  return (
    <main className="ops-page">
      <OpsHead title="Demo copies" lede="The private copies of the sample workspace that /demo makes for visitors, and the job that deletes them once they expire." />
      {notice ? (
        <p role="status" className="card pad tint-leaf">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="card pad tint-coral">
          {error}
        </p>
      ) : null}
      {view === null ? (
        <LoadFailed>{DEMO_STATS_FAILED}</LoadFailed>
      ) : (
        <>
          <p>{view.sentence}</p>
          <div className="ops-kpis">
            <div className="kpi card pad">
              <span className="kpi-value">{view.count}</span>
              <span className="kpi-label">Demo copies</span>
            </div>
            <div className="kpi card pad">
              <span className="kpi-value ops-kpi-text">{view.oldest}</span>
              <span className="kpi-label">Age of the oldest</span>
            </div>
            <div className="kpi card pad">
              <span className="kpi-value ops-kpi-text">{view.size}</span>
              <span className="kpi-label">Database size used</span>
            </div>
          </div>
        </>
      )}
      <section className="card pad-lg stack" aria-labelledby="ops-purge-h">
        <h2 id="ops-purge-h">Run demo purge now</h2>
        <p>
          The purge job runs every hour on its own. This queues it now: the Worker deletes every demo copy that has expired. Copies still in use stay. One
          operator audit row records the request.
        </p>
        <form method="post" action="/api/ops/demo-purge">
          <button className="btn primary" type="submit">
            Run demo purge now
          </button>
        </form>
      </section>
    </main>
  );
}
