// /ops/flags, the operator console Flags tab (CR-01 task 59.1; CR1-R54.5; design "Flags view"). Read-only: DEMO_ENABLED,
// AI_MODE, SANDBOX_MODE, the sign-up mode, the model ids and the budgets, each with the SSM parameter that sets it (from
// infra/parameters.json) or a note that the code fixes it. There is no control that changes a flag, and no secret key is
// listed. Logic in src/views/ops-flags.ts.
import manifest from "../../../infra/parameters.json" with { type: "json" };
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { loadConfig } from "../../../src/platform/config/index.ts";
import { flagsView } from "../../../src/views/ops-flags.ts";
import { OpsHead, TableRegion } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

export default async function OpsFlagsPage() {
  await requireOperator();
  const view = flagsView(loadConfig(), manifest);
  return (
    <main className="ops-page">
      <OpsHead title="Flags" lede="The switches and budgets this site runs with, and where each is set. Nothing here can be changed from the browser." />
      <p className="small muted">
        To change a flag, update its SSM parameter and deploy again: each deploy reads every parameter under {manifest.path}/ into the containers&apos;
        environment.
      </p>
      {view.groups.map((g) => (
        <section key={g.id} className="card pad-lg stack" aria-labelledby={`flags-${g.id}-h`}>
          <h2 id={`flags-${g.id}-h`}>{g.title}</h2>
          <TableRegion label={`${g.title}, scrollable`}>
            <table className="ops-table">
              <caption className="visually-hidden">{g.title}: the current value and where it is set</caption>
              <thead>
                <tr>
                  <th scope="col">Setting</th>
                  <th scope="col">Value</th>
                  <th scope="col">What it does</th>
                  <th scope="col">Set by</th>
                </tr>
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.key} data-flag={r.key}>
                    <th scope="row">
                      {r.label}
                      <span className="ops-sub small muted mono">{r.key}</span>
                    </th>
                    <td className="mono">{r.value}</td>
                    <td>{r.note}</td>
                    <td>{r.source.kind === "ssm" ? <code className="mono">{r.source.parameter}</code> : r.setBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        </section>
      ))}
    </main>
  );
}
