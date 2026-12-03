// The owner's Go live status on the /admin Workspace tab (CR-02 task W2-J5; CR2-R30.2). Server component, read-only: Sandbox
// mode or Live, the four checks with their status words, and the operator's newest change with its reason. Only an operator
// changes it (/ops Workspaces). Logic in src/views/admin-go-live.ts; the facts come from src/ops/own-workspace-pg.ts on the
// Web's workspace client. Styles: styles/pages/admin.css (.admin-go-live).
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient } from "../../src/web-data.ts";
import { createPgOwnWorkspaceStore } from "../../src/ops/own-workspace-pg.ts";
import { GO_LIVE_UNAVAILABLE, ownerGoLiveView, type OwnerGoLiveView } from "../../src/views/admin-go-live.ts";

async function load(workspaceId: string, timeZone: string): Promise<OwnerGoLiveView | null> {
  try {
    const store = createPgOwnWorkspaceStore(await workspaceClient());
    const [facts, last] = await Promise.all([store.goLiveFacts(workspaceId), store.lastGoLiveEvent(workspaceId)]);
    return facts ? ownerGoLiveView(facts, last, timeZone) : null;
  } catch (e) {
    logFailure("/admin go live status", e);
    return null;
  }
}

export async function GoLiveStatusPanel({ workspaceId, timeZone }: { workspaceId: string; timeZone: string }) {
  const view = await load(workspaceId, timeZone);
  return (
    <section className="card pad-lg stack admin-go-live" aria-labelledby="admin-go-live-h" data-go-live={view ? (view.status === "Live" ? "live" : "sandbox") : "unknown"}>
      <div className="admin-go-live-head">
        <h3 id="admin-go-live-h">Go live status</h3>
        {view ? <span className={`pill ${view.tone}`}>{view.status}</span> : null}
      </div>
      {view === null ? (
        <p role="alert" className="small">
          {GO_LIVE_UNAVAILABLE}
        </p>
      ) : (
        <>
          <p>{view.sentence}</p>
          <ul className="admin-go-live-checks" aria-label="Checks for going live">
            {view.checks.map((c) => (
              <li key={c.id} data-check={c.id}>
                <span className={`pill ${c.pill.tone}`}>{c.pill.text}</span> <strong>{c.label}.</strong> {c.words}
              </li>
            ))}
          </ul>
          {view.lastChange ? <p className="small muted">{view.lastChange}</p> : null}
        </>
      )}
    </section>
  );
}
