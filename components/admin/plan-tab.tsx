// /admin Plan and usage tab (CR-01 task 65.2; CR1-R59.1, CR1-R59.2, CR1-R56.4, CR1-R56.5; Addendum 16.2). Server component.
// The plan with its version and start date (or "No plan yet" and what that means), each limit with this month's usage as a
// bar and in words ("41 of 50": sun from 80%, coral at the limit; the bar's width is a class step and the words carry the
// meaning, so colour is never the only signal), what happens at each limit, this month's service charges, the statement
// estimate, "Request a plan change" (posting to /api/admin/plan-requests) and the owner's requests with the operator's note.
// The page has already checked that the session is the owner. Logic in src/views/admin-plan.ts, reads in
// src/views/admin-plan-store.ts; styles in styles/pages/admin-tabs.css. The plan's monthly and yearly prices, and the statement's
// note on the yearly price (CR2-R16.1). SIGNUP_OPEN is read here through signupOpen() and passed to the view, so a demo copy is
// never told to sign up while sign-up is closed (CR2-R16.2).
import "../../styles/pages/admin-tabs.css";
import { logFailure } from "../../src/web-log.ts";
import { planUsageStore, signupOpen } from "../../src/web-data.ts";
import { loadConfig } from "../../src/platform/config/index.ts";
import { MESSAGE_MAX, planTabView, type PlanTabView } from "../../src/views/admin-plan.ts";
import type { AdminTabProps } from "./tab-props.ts";

async function load(props: AdminTabProps): Promise<PlanTabView | null> {
  try {
    const record = await (await planUsageStore()).load(props.session.workspaceId);
    return planTabView({ record, globalBudget: loadConfig().get("AI_DAILY_TOKEN_BUDGET"), query: props.query, signupOpen: signupOpen() });
  } catch (e) {
    logFailure("/admin plan and usage", e);
    return null;
  }
}

export async function PlanTab(props: AdminTabProps) {
  const view = await load(props);
  if (!view) {
    return (
      <div className="atab-pane stack loose" data-tab="plan">
        <p role="alert" className="card pad tint-coral">
          The plan and usage could not be loaded right now. Nothing was changed. Try again in a moment.
        </p>
      </div>
    );
  }
  return (
    <div className="atab-pane stack loose" data-tab="plan">
      {view.done ? (
        <p role="status" className="card pad tint-leaf atab-notice">
          {view.done}
        </p>
      ) : null}
      {view.error ? (
        <p role="alert" className="card pad tint-coral atab-notice">
          {view.error}
        </p>
      ) : null}

      <section className="card pad-lg stack" aria-labelledby="plan-current-h">
        <div className="atab-section-head">
          <span className="kicker">Plan and usage</span>
          <h2 id="plan-current-h">{view.plan ? view.plan.name : view.noPlan ? "No plan yet" : "Your plan"}</h2>
        </div>
        {view.plan ? (
          <dl className="plan-facts">
            <div>
              <dt>Plan</dt>
              <dd>{view.plan.name}</dd>
            </div>
            <div>
              <dt>Version</dt>
              <dd>{view.plan.version}</dd>
            </div>
            <div>
              <dt>Since</dt>
              <dd>{view.plan.started}</dd>
            </div>
            <div>
              <dt>Price, excluding GST</dt>
              <dd>{view.plan.price}</dd>
            </div>
          </dl>
        ) : (
          <p>{view.noPlan}</p>
        )}
      </section>

      {view.plan ? (
        <section className="card pad-lg stack" aria-labelledby="plan-limits-h">
          <h2 id="plan-limits-h">Limits, {view.month}</h2>
          {view.bars.length > 0 ? (
            <ul className="plan-limits" aria-label="Usage against each limit">
              {view.bars.map((b) => (
                <li key={b.key} className="plan-limit" data-limit={b.key} data-tone={b.tone}>
                  <div className="usage-row">
                    <span className="usage-day">{b.label}</span>
                    <span className="usage-bar" aria-hidden="true">
                      <span className={b.fillClass} />
                    </span>
                    <span className="usage-num mono">{b.figure}</span>
                  </div>
                  <span className="visually-hidden">{b.sentence}</span>
                  <p className="small">
                    <strong>{b.modeLabel}.</strong> {b.atLimit}
                  </p>
                  {b.overage ? <p className="small plan-overage">{b.overage}</p> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {view.others.length > 0 ? (
            <ul className="plan-other-limits">
              {view.others.map((o) => (
                <li key={o.key} data-limit={o.key}>
                  <strong>{o.label}:</strong> {o.value}. {o.atLimit}
                </li>
              ))}
            </ul>
          ) : null}
          {view.limitsNote ? <p className="small muted">{view.limitsNote}</p> : null}
          <p className="small muted">Bars turn sun at 80% of a limit and coral once it is reached. Counts run in UTC.</p>
        </section>
      ) : null}

      <section className="card pad-lg stack" aria-labelledby="plan-charges-h">
        <h2 id="plan-charges-h">Service charges, {view.month}</h2>
        {view.chargesEmpty ? (
          <p>{view.chargesEmpty}</p>
        ) : (
          <div className="atab-table-wrap">
            <table className="atab-table">
              <caption className="visually-hidden">Service charges added this month, at the price when they were added, excluding GST</caption>
              <thead>
                <tr>
                  <th scope="col">Charge</th>
                  <th scope="col">Added</th>
                  <th scope="col">Quantity</th>
                  <th scope="col">Price each</th>
                  <th scope="col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {view.charges.map((c, i) => (
                  <tr key={`${i}-${c.name}`}>
                    <th scope="row" data-label="Charge">
                      {c.name}
                    </th>
                    <td data-label="Added">{c.added}</td>
                    <td data-label="Quantity" className="mono">
                      {c.quantity}
                    </td>
                    <td data-label="Price each" className="mono">
                      {c.unitPrice}
                    </td>
                    <td data-label="Amount" className="mono">
                      {c.amount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card pad-lg stack" aria-labelledby="plan-statement-h">
        <h2 id="plan-statement-h">Statement estimate, {view.month}</h2>
        <dl className="plan-statement">
          <div>
            <dt>Plan</dt>
            <dd className="mono">{view.statement.plan}</dd>
          </div>
          <div>
            <dt>Service charges</dt>
            <dd className="mono">{view.statement.charges}</dd>
          </div>
          <div className="plan-statement-total">
            <dt>Total</dt>
            <dd className="mono">{view.statement.total}</dd>
          </div>
        </dl>
        {view.statement.yearlyNote ? <p className="small">{view.statement.yearlyNote}</p> : null}
        <p>
          <strong>{view.statement.label}</strong> {view.statement.gstNote}
        </p>
      </section>

      <section className="card pad-lg stack" aria-labelledby="plan-request-h">
        <h2 id="plan-request-h">Request a plan change</h2>
        <p className="small muted">The operator reads your request and answers here. Nothing is charged through the App; you receive an invoice.</p>
        {view.formClosed ? (
          <p className="card pad tint-bg2">{view.formClosed}</p>
        ) : (
          <form method="post" action="/api/admin/plan-requests" className="admin-form">
            <div className="field">
              <label htmlFor="plan-request-plan">Plan you would like</label>
              <select id="plan-request-plan" name="plan" required defaultValue="">
                <option value="" disabled>
                  Choose a plan
                </option>
                {view.choices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="plan-request-message">Message for the operator (optional)</label>
              <textarea id="plan-request-message" name="message" rows={3} maxLength={MESSAGE_MAX} aria-describedby="plan-request-message-hint" />
              <p id="plan-request-message-hint" className="small muted">
                At most {MESSAGE_MAX} characters. Do not include anyone's personal details.
              </p>
            </div>
            <div className="admin-form-actions">
              <button type="submit" className="btn primary">
                Request a plan change
              </button>
            </div>
          </form>
        )}
        {view.requests.length > 0 ? (
          <>
            <h3>Your requests</h3>
            <ul className="plan-requests">
              {view.requests.map((r) => (
                <li key={r.id} className="card pad tint-bg2 stack tight" data-request={r.id} data-status={r.status}>
                  <div className="plan-request-head">
                    <strong>{r.plan}</strong>
                    <span className={r.pill}>{r.statusLabel}</span>
                  </div>
                  <p className="small">
                    Asked on {r.asked}
                    {r.closed ? `, closed on ${r.closed}` : ""}.
                  </p>
                  {r.message ? <p className="plan-pre">Your message: {r.message}</p> : null}
                  {r.status !== "open" ? <p className="plan-pre">Operator&apos;s note: {r.note ?? "No note."}</p> : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
    </div>
  );
}
