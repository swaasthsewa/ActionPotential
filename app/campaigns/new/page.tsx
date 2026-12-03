// /campaigns/new (CR-02 W2-H1; CR2-R27.1, CR2-P4): the audience builder. The owner filters by purpose, channel, event, tag and
// stage and sees live counts from eligibleAudience ("28 eligible · 4 no marketing opt-in · 2 withdrawn"), which reads each
// person's consent and records nothing; then names the campaign and writes the template, checked here as it would be on save
// (the number check with the workspace's own identifiers, and the injection check). One form: "Update counts" is a GET to this
// page that keeps every field; "Save campaign" posts to /api/campaigns. With script, a filter change updates the counts.
// Owner only. UNVERIFIED under Next.js; the logic is in src/views/campaigns.ts and src/modules/campaigns.
import "../../../styles/pages/campaigns.css";
import { logFailure } from "../../../src/web-log.ts";
import { eventStore, sessionOrRedirect } from "../../../src/web-data.ts";
import { eligibleAudience } from "../../../src/modules/consent/contracts.ts";
import { ownIdentifiers } from "../../../src/ops/contracts.ts";
import { audienceFilter, MAX_BODY_CHARS, MAX_NAME_CHARS, MAX_SUBJECT_CHARS, parseAudienceSpec, parseTemplate, templateProblem, type CampaignAudienceSpec } from "../../../src/modules/campaigns/index.ts";
import { campaignContext } from "../../../src/views/campaign-deps.ts";
import {
  campaignErrorText,
  campaignOwnerOnly,
  COUNTS_NOTE,
  countsView,
  filterOptions,
  NOTHING_SENT,
  TEMPLATE_HINT,
  templateProblemText,
  WITHDRAW_LINK_NOTE,
  type CountsView,
  type EventOption,
} from "../../../src/views/campaigns.ts";
import { OwnerOnly } from "../../../components/owner-only.tsx";
import { AppPage } from "../../../components/shell/app-page.tsx";
import { AutoCounts } from "../../../components/campaigns/auto-counts.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "New campaign · ActionPotential" };

type Param = string | string[] | undefined;
type Query = Record<"purpose" | "channel" | "event" | "tag" | "stage" | "name" | "subject" | "body" | "error" | "check", Param>;
const first = (v: Param): string | undefined => (Array.isArray(v) ? v[0] : v);

const DEFAULT_SPEC: CampaignAudienceSpec = { purpose: "marketing_whatsapp", channel: "whatsapp", filter: {} };

export default async function NewCampaignPage({ searchParams }: { searchParams?: Promise<Partial<Query>> }) {
  const session = await sessionOrRedirect();
  const refused = campaignOwnerOnly(session.role);
  if (refused) return <OwnerOnly title="New campaign" view={refused} />;
  const q = (await searchParams) ?? {};
  const get = (k: string): string | undefined => first(q[k as keyof Query]);
  const parsed = get("purpose") === undefined && get("channel") === undefined ? ({ ok: true, spec: DEFAULT_SPEC } as const) : parseAudienceSpec(get);
  const spec = parsed.ok ? parsed.spec : DEFAULT_SPEC;
  const filterError = parsed.ok ? null : campaignErrorText(parsed.error);
  const { name, template } = parseTemplate(get, spec.channel);
  const errorText = campaignErrorText(get("error"));

  let events: EventOption[] = [];
  let counts: CountsView | null = null;
  let countsFailed = false;
  let check: string | null = null;
  try {
    events = (await (await eventStore()).list(session.workspaceId)).map((e) => ({ id: e.id, name: e.name }));
  } catch (e) {
    logFailure("/campaigns/new events", e);
  }
  try {
    const ctx = await campaignContext(session.workspaceId);
    counts = countsView(await eligibleAudience(audienceFilter(spec), ctx), spec.purpose, spec.channel);
  } catch (e) {
    countsFailed = true;
    logFailure("/campaigns/new counts", e);
  }
  // The template is checked as typed, once there is text to check.
  if (template.body !== "" || (template.subject ?? "") !== "") {
    let own;
    try {
      own = await ownIdentifiers(session.workspaceId);
    } catch {
      own = undefined;
    }
    const problem = templateProblem(null, template, spec.channel, own);
    check = problem ? templateProblemText(problem) : null;
  }
  const opts = filterOptions(events);
  const ev = spec.filter.eventId ?? "";
  return (
    <AppPage
      kicker="Campaigns"
      title="New campaign"
      lede={NOTHING_SENT}
      className="campaign-page"
      notice={
        <>
          {errorText ? (
            <p role="alert" className="app-error">
              {errorText}
            </p>
          ) : null}
          {filterError ? (
            <p role="alert" className="app-error">
              {filterError.replace(" Nothing was saved.", "")}
            </p>
          ) : null}
        </>
      }
    >
      <form id="campaign-form" method="post" action="/api/campaigns" className="stack">
        <section className="card pad stack" aria-labelledby="who-h">
          <h2 id="who-h">Who</h2>
          <div className="campaign-filter">
            <div className="field">
              <label htmlFor="campaign-purpose">Purpose</label>
              <select id="campaign-purpose" name="purpose" defaultValue={spec.purpose} data-counts="">
                {opts.purposes.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="campaign-channel">Channel</label>
              <select id="campaign-channel" name="channel" defaultValue={spec.channel} data-counts="">
                {opts.channels.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="campaign-event">Event</label>
              <select id="campaign-event" name="event" defaultValue={ev} data-counts="">
                {opts.events.map((o) => (
                  <option key={o.value || "any"} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="campaign-tag">Tag</label>
              <select id="campaign-tag" name="tag" defaultValue={spec.filter.tag ?? ""} data-counts="">
                {opts.tags.map((o) => (
                  <option key={o.value || "any"} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="campaign-stage">Deal stage</label>
              <select id="campaign-stage" name="stage" defaultValue={spec.filter.stage ?? ""} data-counts="">
                {opts.stages.map((o) => (
                  <option key={o.value || "any"} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div aria-live="polite" className="stack">
            {counts ? (
              <>
                <p className="campaign-counts" id="campaign-counts">
                  {counts.line}
                </p>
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
            ) : countsFailed ? (
              <p role="alert" className="app-error">
                The counts could not be read right now. Nothing was recorded. Press Update counts to try again.
              </p>
            ) : null}
            <p className="small muted">{COUNTS_NOTE}</p>
          </div>
          <div className="campaign-form-actions">
            <button id="campaign-count" type="submit" formMethod="get" formAction="/campaigns/new" formNoValidate className="btn line">
              Update counts
            </button>
          </div>
        </section>

        <section className="card pad stack" aria-labelledby="what-h">
          <h2 id="what-h">What</h2>
          <div className="campaign-template">
            <div className="field">
              <label htmlFor="campaign-name">Campaign name</label>
              <input id="campaign-name" name="name" defaultValue={name} maxLength={MAX_NAME_CHARS} required autoComplete="off" />
            </div>
            {spec.channel === "email" ? (
              <div className="field">
                <label htmlFor="campaign-subject">Email subject</label>
                <input id="campaign-subject" name="subject" defaultValue={template.subject ?? ""} maxLength={MAX_SUBJECT_CHARS} required autoComplete="off" />
              </div>
            ) : null}
            <div className="field">
              <label htmlFor="campaign-body">Message</label>
              <span id="campaign-hint" className="app-muted">{TEMPLATE_HINT}</span>
              <textarea id="campaign-body" name="body" defaultValue={template.body} maxLength={MAX_BODY_CHARS} required aria-describedby={check ? "campaign-hint campaign-check" : "campaign-hint"} />
            </div>
            {check ? (
              <p id="campaign-check" role="alert" className="app-error">
                {check}
              </p>
            ) : null}
            <p className="small muted">{WITHDRAW_LINK_NOTE}</p>
          </div>
          <div className="campaign-form-actions">
            <button type="submit" formMethod="get" formAction="/campaigns/new" formNoValidate className="btn line">
              Check the message
            </button>
            <button type="submit" className="btn primary">
              Save campaign
            </button>
            <a className="btn line" href="/campaigns">
              Cancel
            </a>
          </div>
        </section>
      </form>
      <form method="post" action="/api/exports/audience" className="campaign-actions">
        <input type="hidden" name="purpose" value={spec.purpose} />
        <input type="hidden" name="channel" value={spec.channel} />
        <input type="hidden" name="event" value={ev} />
        <input type="hidden" name="tag" value={spec.filter.tag ?? ""} />
        <input type="hidden" name="stage" value={spec.filter.stage ?? ""} />
        <button type="submit" className="btn line">
          Download this audience (CSV)
        </button>
      </form>
      <AutoCounts formId="campaign-form" buttonId="campaign-count" />
    </AppPage>
  );
}
