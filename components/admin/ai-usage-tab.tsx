// /admin AI usage and budget tab (CR-01 task 52.4; CR1-R51.2, OD-W tab 4). Server component. Tokens per UTC day for the last
// 14 days against AI_DAILY_TOKEN_BUDGET, as a bar list (one row a day, the bar width a class step, the number), "Tokens per
// purpose" (ai_usage_calls, CR-A01: input and output tokens, calls and an estimated cost per purpose and model), and "Items
// made": facts per AI purpose and drafts. Under AI_MODE=simulator the tab says the
// Simulators use no paid tokens. The page has already checked that the session is the owner. Logic in
// src/views/admin-ai-usage.ts, reads in src/views/ai-usage-store.ts; styles in styles/pages/admin-tabs.css.
import "../../styles/pages/admin-tabs.css";
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient } from "../../src/web-data.ts";
import { aiCostRates, loadConfig } from "../../src/platform/config/index.ts";
import { systemNow } from "../../src/platform/clock/index.ts";
import { loadAiUsage } from "../../src/views/ai-usage-store.ts";
import { aiUsageView, usageWindow, USAGE_DAYS, type AiUsageView } from "../../src/views/admin-ai-usage.ts";
import type { AdminTabProps } from "./tab-props.ts";

async function load(workspaceId: string): Promise<AiUsageView | null> {
  try {
    const config = loadConfig();
    const at = systemNow();
    const record = await loadAiUsage(await workspaceClient(), workspaceId, usageWindow(at));
    return aiUsageView(record, config.get("AI_DAILY_TOKEN_BUDGET"), config.get("AI_MODE"), at, aiCostRates(config));
  } catch (e) {
    logFailure("/admin ai usage", e);
    return null;
  }
}

export async function AiUsageTab({ session }: AdminTabProps) {
  const view = await load(session.workspaceId);
  if (!view) {
    return (
      <div className="atab-pane stack loose" data-tab="ai">
        <p role="alert" className="card pad tint-coral">
          The AI usage could not be loaded right now. Nothing was changed. Try again in a moment.
        </p>
      </div>
    );
  }
  return (
    <div className="atab-pane stack loose" data-tab="ai">
      {view.simulated ? <p className="card pad tint-plum atab-notice">{view.simulatedNote}</p> : null}

      <section className="card pad-lg stack" aria-labelledby="ai-budget-h">
        <div className="atab-section-head">
          <span className="kicker">AI usage and budget</span>
          <h2 id="ai-budget-h">Tokens per day</h2>
        </div>
        <p>{view.sentence}</p>
        <div className="grid3 atab-kpis">
          <div className="kpi">
            <span className="kpi-value">{view.today}</span>
            <span className="kpi-label">Tokens used today</span>
          </div>
          <div className="kpi">
            <span className="kpi-value">{view.budget}</span>
            <span className="kpi-label">Daily budget</span>
          </div>
          <div className="kpi">
            <span className="kpi-value">{view.total}</span>
            <span className="kpi-label">Tokens in the last {USAGE_DAYS} days</span>
          </div>
        </div>
        <p className="small muted">
          Days run from midnight UTC, as the budget counts them. {view.todayLeft} tokens are left today.
        </p>
        <ol className="usage-list" aria-label={`Tokens per day, last ${USAGE_DAYS} days, newest first`}>
          {view.days.map((d) => (
            <li key={d.day} className="usage-row" data-day={d.day} data-step={d.step}>
              <span className="usage-day" aria-hidden="true">
                {d.label}
              </span>
              <span className="usage-bar" aria-hidden="true">
                <span className={d.fillClass} />
              </span>
              <span className="usage-num mono" aria-hidden="true">
                {d.tokens}
              </span>
              <span className="visually-hidden">{d.summary}</span>
            </li>
          ))}
        </ol>
        <p className="small muted">{view.purposeNote}</p>
      </section>

      <section className="card pad-lg stack" aria-labelledby="ai-split-h">
        <h2 id="ai-split-h">Tokens per purpose</h2>
        <p className="small muted">Input and output tokens per AI purpose and model in the last {USAGE_DAYS} days, as the provider reported them.</p>
        {view.splitEmpty ? (
          <p>{view.splitEmpty}</p>
        ) : (
          <div className="atab-table-wrap">
            <table className="atab-table">
              <caption className="visually-hidden">Tokens per AI purpose and model, most tokens first</caption>
              <thead>
                <tr>
                  <th scope="col">Purpose</th>
                  <th scope="col">Model</th>
                  <th scope="col">Calls</th>
                  <th scope="col">Input tokens</th>
                  <th scope="col">Output tokens</th>
                  <th scope="col">Estimated cost</th>
                </tr>
              </thead>
              <tbody>
                {view.split.map((r) => (
                  <tr key={r.key} data-purpose={r.key}>
                    <th scope="row" data-label="Purpose">
                      {r.label}
                    </th>
                    <td data-label="Model" className="mono">
                      {r.model}
                    </td>
                    <td data-label="Calls" className="mono">
                      {r.calls}
                    </td>
                    <td data-label="Input tokens" className="mono">
                      {r.input}
                    </td>
                    <td data-label="Output tokens" className="mono">
                      {r.output}
                    </td>
                    <td data-label="Estimated cost" className="mono">
                      {r.cost}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="small muted">{view.costNote}</p>
      </section>

      <section className="card pad-lg stack" aria-labelledby="ai-items-h">
        <h2 id="ai-items-h">Items made</h2>
        <p className="small muted">What each AI purpose produced in the last {USAGE_DAYS} days.</p>
        {view.itemsEmpty ? (
          <p>{view.itemsEmpty}</p>
        ) : (
          <ul className="atab-counts">
            {view.items.map((i) => (
              <li key={i.key} className="card pad tint-bg2 atab-count">
                <span className="atab-count-label">{i.label}</span>
                <span className="atab-count-num mono">
                  {i.count}
                  {i.note ? <span className="small muted"> {i.note}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
