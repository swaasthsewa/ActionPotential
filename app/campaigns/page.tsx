// /campaigns (CR-02 W2-H1; CR2-R27.1, CR2-R28.1): the owner's campaigns, newest first, with their waves, drafts and sent
// counts, and the CSV exports of people and the pipeline. Owner only: staff see the shared refusal. On the V1 shell (AppPage,
// kicker "Campaigns"). UNVERIFIED under Next.js; the logic is in src/views/campaigns.ts.
import "../../styles/pages/campaigns.css";
import { logFailure } from "../../src/web-log.ts";
import { sessionOrRedirect, workspaceClient } from "../../src/web-data.ts";
import { listCampaigns } from "../../src/modules/campaigns/pg-store.ts";
import { campaignListView, campaignOwnerOnly, type CampaignListView } from "../../src/views/campaigns.ts";
import { OwnerOnly } from "../../components/owner-only.tsx";
import { AppPage } from "../../components/shell/app-page.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Campaigns · ActionPotential" };

type Param = string | string[] | undefined;
const first = (v: Param): string | undefined => (Array.isArray(v) ? v[0] : v);

const LIST_ERRORS: Record<string, string> = {
  not_found: "That campaign is not in this workspace.",
  export_failed: "The export could not be made right now. Nothing was downloaded. Try again.",
};

export default async function CampaignsPage({ searchParams }: { searchParams?: Promise<{ error?: Param }> }) {
  const session = await sessionOrRedirect();
  const refused = campaignOwnerOnly(session.role);
  if (refused) return <OwnerOnly title="Campaigns" view={refused} />;
  const code = first((await searchParams)?.error);
  const error = code && Object.hasOwn(LIST_ERRORS, code) ? LIST_ERRORS[code] : null;
  let view: CampaignListView | null = null;
  try {
    view = campaignListView(await listCampaigns(await workspaceClient(), session.workspaceId));
  } catch (e) {
    logFailure("/campaigns", e);
  }
  return (
    <AppPage
      kicker="Campaigns"
      title={view ? view.sentence : "Campaigns could not be loaded"}
      lede="A campaign prepares one waiting draft for each person who agreed to that kind of message. Nothing is sent by ActionPotential."
      className="campaigns-page"
      actions={
        <a className="btn primary" href="/campaigns/new">
          New campaign
        </a>
      }
      notice={
        error ? (
          <p role="alert" className="app-error">
            {error}
          </p>
        ) : null
      }
    >
      {!view ? (
        <section className="app-card" role="alert">
          <h2>Something went wrong</h2>
          <p>Your campaigns could not be loaded right now. Nothing was changed.</p>
          <a className="btn line" href="/campaigns">
            Try again
          </a>
        </section>
      ) : view.empty ? (
        <section className="card pad stack" aria-labelledby="campaigns-empty-h">
          <h2 id="campaigns-empty-h">Start with who should hear from you</h2>
          <p>{view.empty.message}</p>
          <a className="btn primary" href={view.empty.action.href}>
            {view.empty.action.label}
          </a>
        </section>
      ) : (
        <section className="card pad stack" aria-labelledby="campaigns-list-h">
          <h2 id="campaigns-list-h">Your campaigns</h2>
          <div className="campaign-table-wrap" role="region" aria-labelledby="campaigns-list-h" tabIndex={0}>
            <table className="campaign-table">
              <thead>
                <tr>
                  <th scope="col">Campaign</th>
                  <th scope="col">Purpose and channel</th>
                  <th scope="col">Waves</th>
                  <th scope="col">Drafts</th>
                  <th scope="col">Sent</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">
                      <a href={r.href}>{r.name}</a>
                    </th>
                    <td>{r.audience}</td>
                    <td>{r.waves}</td>
                    <td>{r.drafts}</td>
                    <td>{r.sent}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <section className="card pad stack" aria-labelledby="exports-h">
        <h2 id="exports-h">Exports</h2>
        <p>
          Download a CSV file for a spreadsheet. Erased people are listed without any personal details; people who withdrew are listed with their status and
          without their phone or email. Each download is recorded in the audit log with its kind and number of rows.
        </p>
        <div className="campaign-actions">
          <form method="post" action="/api/exports/people">
            <button type="submit" className="btn line">
              Download people (CSV)
            </button>
          </form>
          <form method="post" action="/api/exports/pipeline">
            <button type="submit" className="btn line">
              Download pipeline (CSV)
            </button>
          </form>
        </div>
      </section>
    </AppPage>
  );
}
