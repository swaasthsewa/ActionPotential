// /campaigns/[id] (CR-02 W2-H1, W2-H2; CR2-R27.1 to CR2-R27.3, CR2-P4): one campaign. Its audience counted again now (through
// eligibleAudience, which records nothing), its template with today's check, "Launch wave N" (one waiting draft per eligible
// person through composeDraft, origin campaign, each with the receipt's withdraw link), the progress of each wave (waiting,
// approved, opened, sent), the Approval desk filtered by this campaign, and the audience as CSV. Owner only. Nothing is sent.
// UNVERIFIED under Next.js; the logic is in src/views/campaigns.ts and src/modules/campaigns.
import "../../../styles/pages/campaigns.css";
import { notFound } from "next/navigation";
import { logFailure } from "../../../src/web-log.ts";
import { eventStore, sessionOrRedirect, workspaceClient } from "../../../src/web-data.ts";
import { eligibleAudience } from "../../../src/modules/consent/contracts.ts";
import { ownIdentifiers } from "../../../src/ops/contracts.ts";
import { audienceFilter, isUuid, templateProblem, type TemplateProblem } from "../../../src/modules/campaigns/index.ts";
import { campaignWaves, getCampaign, waveDraftStates } from "../../../src/modules/campaigns/pg-store.ts";
import { campaignContext } from "../../../src/views/campaign-deps.ts";
import {
  campaignDetailErrorText,
  campaignDetailView,
  campaignDoneText,
  campaignOwnerOnly,
  COUNTS_NOTE,
  countsView,
  NOTHING_SENT,
  templateProblemText,
  WITHDRAW_LINK_NOTE,
  type CountsView,
  type EventOption,
} from "../../../src/views/campaigns.ts";
import { OwnerOnly } from "../../../components/owner-only.tsx";
import { AppPage } from "../../../components/shell/app-page.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Campaign · ActionPotential" };

type Param = string | string[] | undefined;
const first = (v: Param): string | undefined => (Array.isArray(v) ? v[0] : v);
const count = (v: Param): number | null => {
  const s = first(v);
  return s !== undefined && /^\d{1,4}$/.test(s) ? Number(s) : null;
};

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ done?: Param; error?: Param; wave?: Param; drafted?: Param }> }) {
  const session = await sessionOrRedirect();
  const refused = campaignOwnerOnly(session.role);
  if (refused) return <OwnerOnly title="Campaign" view={refused} />;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const q = (await searchParams) ?? {};
  const client = await workspaceClient();
  const campaign = await getCampaign(client, session.workspaceId, id.toLowerCase());
  if (!campaign) notFound();

  let events: EventOption[] = [];
  try {
    events = (await (await eventStore()).list(session.workspaceId)).map((e) => ({ id: e.id, name: e.name }));
  } catch (e) {
    logFailure("/campaigns/[id] events", e);
  }
  let counts: CountsView | null = null;
  try {
    counts = countsView(await eligibleAudience(audienceFilter(campaign), await campaignContext(session.workspaceId)), campaign.purpose, campaign.channel);
  } catch (e) {
    logFailure("/campaigns/[id] counts", e);
  }
  let problem: TemplateProblem | null = null;
  let own;
  try {
    own = await ownIdentifiers(session.workspaceId);
  } catch {
    own = undefined;
  }
  problem = templateProblem(null, { subject: campaign.subject, body: campaign.body }, campaign.channel, own);
  let view;
  let wavesFailed = false;
  try {
    view = campaignDetailView(campaign, events, await campaignWaves(client, session.workspaceId, campaign.id), await waveDraftStates(client, session.workspaceId, campaign.id), counts, problem);
  } catch (e) {
    wavesFailed = true;
    logFailure("/campaigns/[id] waves", e);
    view = campaignDetailView(campaign, events, [], [], null, problem);
  }
  const done = campaignDoneText(first(q.done), count(q.wave), count(q.drafted));
  const error = campaignDetailErrorText(first(q.error));
  return (
    <AppPage
      kicker="Campaign"
      title={view.title}
      lede={`${view.audience}. ${view.filter}. ${view.sentence}.`}
      className="campaign-page"
      actions={
        <>
          <a className="btn line" href={view.deskHref}>
            Open its drafts on the Approval desk
          </a>
          <a className="btn line" href="/campaigns">
            All campaigns
          </a>
        </>
      }
      notice={
        <>
          {done ? (
            <p role="status" className="app-status">
              {done}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="app-error">
              {error}
            </p>
          ) : null}
        </>
      }
    >
      <section className="card pad stack" aria-labelledby="audience-h">
        <h2 id="audience-h">Audience now</h2>
        {counts ? (
          <>
            <p className="campaign-counts">{counts.line}</p>
            {counts.legend.length > 0 ? (
              <ul className="campaign-legend small">
                {counts.legend.map((l) => (
                  <li key={l.reason}>
                    <strong>
                      {l.count} {l.words}:
                    </strong>{" "}
                    {l.explained}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <p role="alert" className="app-error">
            The audience could not be counted right now. Nothing was recorded. Reload the page to try again.
          </p>
        )}
        <p className="small muted">{COUNTS_NOTE}</p>
        <form method="post" action="/api/exports/audience" className="campaign-actions">
          <input type="hidden" name="campaign" value={campaign.id} />
          <button type="submit" className="btn line">
            Download this audience (CSV)
          </button>
        </form>
      </section>

      <section className="card pad stack" aria-labelledby="message-h">
        <h2 id="message-h">Message</h2>
        {view.subject ? (
          <p>
            <strong>Subject:</strong> {view.subject}
          </p>
        ) : null}
        <pre className="campaign-message">{view.body}</pre>
        <p className="small muted">{WITHDRAW_LINK_NOTE}</p>
        {problem ? (
          <p role="alert" className="app-error">
            {templateProblemText(problem)} Start a new campaign with a changed message.
          </p>
        ) : null}
      </section>

      <section className="card pad stack" aria-labelledby="launch-h">
        <h2 id="launch-h">Launch</h2>
        <p>{NOTHING_SENT}</p>
        {view.launch ? (
          <form method="post" action={`/api/campaigns/${campaign.id}/waves`} className="campaign-actions">
            <input type="hidden" name="wave" value={String(view.nextWave)} />
            <button type="submit" className="btn primary">
              {view.launch.label}
            </button>
            <p className="small muted">{view.launch.note}</p>
          </form>
        ) : (
          <p className="small muted">
            {problem ? "No wave can launch while the message fails its check." : counts && counts.eligible === 0 ? "No one is eligible right now, so no wave can launch." : "The audience could not be counted, so no wave can launch right now."}
          </p>
        )}
      </section>

      <section className="card pad stack" aria-labelledby="waves-h">
        <h2 id="waves-h">Waves</h2>
        {wavesFailed ? (
          <p role="alert" className="app-error">
            The waves could not be loaded right now. Nothing was changed.
          </p>
        ) : view.waves.length === 0 ? (
          <p>No wave launched yet. Each wave appears here with its drafts: waiting, approved, opened in your own app, and sent once you choose I sent it.</p>
        ) : (
          <div className="campaign-table-wrap" role="region" aria-labelledby="waves-caption" tabIndex={0}>
            <table className="campaign-table">
              <caption id="waves-caption">Progress per wave</caption>
              <thead>
                <tr>
                  <th scope="col">Wave</th>
                  <th scope="col">Launched</th>
                  <th scope="col">Drafted</th>
                  <th scope="col">Excluded</th>
                  <th scope="col">Waiting for a later wave</th>
                  <th scope="col">Progress</th>
                </tr>
              </thead>
              <tbody>
                {view.waves.map((w) => (
                  <tr key={w.wave}>
                    <th scope="row">{w.label}</th>
                    <td>{w.launched}</td>
                    <td>{w.drafted}</td>
                    <td>{w.excluded}</td>
                    <td>{w.queued}</td>
                    <td>{w.progress}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="small muted">Opened means opened in your own WhatsApp or mail app. Sent counts only the drafts you marked I sent it.</p>
      </section>
    </AppPage>
  );
}
