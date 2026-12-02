// "Run demo purge now" on the operator console Demo copies tab (CR-01 task 59.1; CR1-R54.4, CR1-R53.5, CR1-P12). Pure: the
// store and the logger are injected, so it is unit tested. app/api/ops/demo-purge/route.ts checks the origin and the operator
// session first (opsCrossSite, operatorForRoute) and then calls this. The store's queueDemoPurge calls ops_queue_demo_purge,
// which queues the existing demo_cleanup job and writes exactly one ops_audit row in the same statement, so a refused or
// failed call leaves neither. The answer is always a 303 back to the tab with a fixed code (src/views/ops-demo.ts).
import type { OpsStore } from "./pg-store.ts";
import type { OpsResponse } from "./signin.ts";
import type { DemoPurgeError, DemoPurgeNotice } from "../views/ops-demo.ts";

export const DEMO_COPIES_PATH = "/ops/demo-copies";

export interface DemoPurgeDeps {
  /** The ops store (opened lazily, so a pool that cannot connect is a failure like any other). */
  store: () => Promise<Pick<OpsStore, "queueDemoPurge">>;
  /** A failure, for the log. The error text is masked by the logger and never shown. */
  logFailure: (where: string, e: unknown) => void;
}

const back = (q: `notice=${DemoPurgeNotice}` | `error=${DemoPurgeError}`): OpsResponse => ({ status: 303, location: `${DEMO_COPIES_PATH}?${q}`, setCookies: [] });

/** SQLSTATE no_data_found: ops_queue_demo_purge found no workspace to run the job in. */
const NO_DATA_FOUND = "P0002";

const sqlState = (e: unknown): string | null => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
};

export async function handleDemoPurge(deps: DemoPurgeDeps, operatorId: string): Promise<OpsResponse> {
  try {
    await (await deps.store()).queueDemoPurge(operatorId);
    return back("notice=purge_queued");
  } catch (e) {
    if (sqlState(e) === NO_DATA_FOUND) return back("error=no_workspace");
    deps.logFailure("/api/ops/demo-purge", e);
    return back("error=purge_failed");
  }
}
