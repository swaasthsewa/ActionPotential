// /ops/plan-requests, the operator console Plan requests tab (CR-01 task 65.2; CR1-R59.2, CR1-P9). The "Request a plan change"
// rows of every workspace (workspace name, requested plan, the owner's message; no person field), filtered by GET ?status=
// (open by default), and for an open request "Mark done" or "Mark declined" with an optional note the owner sees on Admin,
// posting to /api/ops/plan-requests (src/ops/console-actions.ts). Data through the ap_ops pool only (ops_plan_requests,
// plans). Logic in src/views/ops-plan-requests.ts.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import { OPERATOR_NOTE_MAX } from "../../../src/ops/console-forms.ts";
import { logFailure } from "../../../src/web-log.ts";
import { firstParam } from "../../../src/views/ops-format.ts";
import { parseRequestFilter, planRequestsView, REQUEST_FILTERS, type PlanRequestsView } from "../../../src/views/ops-plan-requests.ts";
import { LoadFailed, Notices, OpsHead } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

type Search = { status?: string | string[]; notice?: string | string[]; error?: string | string[] };

export default async function OpsPlanRequestsPage({ searchParams }: { searchParams?: Promise<Search> }) {
  await requireOperator();
  const params = await searchParams;
  const { filter, refused } = parseRequestFilter(firstParam(params?.status));
  let view: PlanRequestsView | null = null;
  try {
    const store = await opsReadStore();
    const [requests, plans] = await Promise.all([store.planRequests(filter === "all" ? null : filter), store.plans()]);
    view = planRequestsView(requests, plans, filter, { notice: firstParam(params?.notice), error: firstParam(params?.error), refused });
  } catch (e) {
    logFailure("/ops/plan-requests", e);
  }
  return (
    <main className="ops-page">
      <OpsHead title="Plan requests" lede="Requests from workspace owners to change their plan. Mark each one done or declined, with a note the owner sees on Admin." />
      <form method="get" action="/ops/plan-requests" className="ops-filters card pad" aria-label="Choose the requests">
        <div className="field">
          <label htmlFor="req-status">Status</label>
          <select id="req-status" name="status" defaultValue={filter}>
            {REQUEST_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        <div className="cluster ops-filter-actions">
          <button type="submit" className="btn primary">
            Show
          </button>
        </div>
      </form>
      {view === null ? (
        <LoadFailed>The plan requests could not be read right now. Try again in a moment.</LoadFailed>
      ) : (
        <>
          <Notices notice={view.notice} error={view.error} />
          <h2>{view.filterLabel} requests</h2>
          {view.empty ? <p className="card pad tint-bg2">{view.empty}</p> : <p>{view.sentence}</p>}
          <ul className="ops-card-list">
            {view.requests.map((r) => (
              <li key={r.id} className="card pad stack ops-version" data-request={r.id} data-status={r.status}>
                <div className="ops-version-head">
                  <h3>{r.workspace}</h3>
                  <span className={r.pill}>{r.statusLabel}</span>
                </div>
                <dl className="ops-facts">
                  <div>
                    <dt>Requested plan</dt>
                    <dd>{r.plan}</dd>
                  </div>
                  <div>
                    <dt>Asked</dt>
                    <dd>{r.created}</dd>
                  </div>
                  {r.closed ? (
                    <div>
                      <dt>Closed</dt>
                      <dd>{r.closed}</dd>
                    </div>
                  ) : null}
                </dl>
                <div>
                  <h4 className="ops-subhead">Message from the owner</h4>
                  <p className="ops-pre">{r.message ?? "No message."}</p>
                </div>
                {r.open ? (
                  <form method="post" action="/api/ops/plan-requests" className="ops-form">
                    <input type="hidden" name="requestId" value={r.id} />
                    <div className="field ops-form-wide">
                      <label htmlFor={`note-${r.id}`}>Note for the owner (optional)</label>
                      <textarea id={`note-${r.id}`} name="note" rows={3} maxLength={OPERATOR_NOTE_MAX} aria-describedby={`note-${r.id}-hint`} />
                      <p id={`note-${r.id}-hint`} className="small muted">
                        At most {OPERATOR_NOTE_MAX} characters. The owner sees it on the Plan and usage tab of Admin.
                      </p>
                    </div>
                    <div className="cluster ops-form-wide">
                      <button type="submit" name="status" value="done" className="btn primary">
                        Mark done
                      </button>
                      <button type="submit" name="status" value="declined" className="btn line">
                        Mark declined
                      </button>
                    </div>
                  </form>
                ) : (
                  <div>
                    <h4 className="ops-subhead">Your note</h4>
                    <p className="ops-pre">{r.note ?? "No note."}</p>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
