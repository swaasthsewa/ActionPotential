// /approvals (task 16.5; CR-01 task 20.3, CR1-R32.2, CR1-R32.4: the outcome strip and log after hand-over; task 29.1,
// CR1-R38.2: the live number check on the edit box, and Approve disabled while a number is not in any source). UNVERIFIED:
// Next.js is not installed here. The logic is in src/views/approvals.ts and src/views/approval-outcomes.ts.
import "../../styles/pages/approvals.css";
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient, sessionOrRedirect } from "../../src/web-data.ts";
import { loadApprovals, loadClosedDrafts, workspaceSandbox } from "../../src/views/approvals-store.ts";
import { loadOutcomeStates } from "../../src/modules/outcomes/pg-store.ts";
import { Simulated, StatusBadge } from "../../components/shell.tsx";
import { ClosedDrafts } from "../../components/approvals/closed-drafts.tsx";
import { approvalErrorMessage, approvalsPageView, MAX_BODY_CHARS } from "../../src/views/approvals.ts";
import { ApproveButton, NumberCheckedBody } from "../../components/approvals/number-check.tsx";
import { closedDeskView, type ClosedDeskView } from "../../src/views/approval-outcomes.ts";
import { outcomeErrorMessage } from "../../src/views/outcome.ts";

export const dynamic = "force-dynamic";

type Param = string | string[] | undefined;
const first = (v: Param): string | undefined => (Array.isArray(v) ? v[0] : v);

export default async function ApprovalsPage({ searchParams }: { searchParams?: Promise<{ error?: Param; outcome?: Param; draft?: Param }> }) {
  const session = await sessionOrRedirect();
  const q = await searchParams;
  // The desk's own codes, then the outcome route's; the text always comes from a fixed table, never from the URL.
  const code = first(q?.error);
  const flash = approvalErrorMessage(code) ?? outcomeErrorMessage(code);
  let view;
  let closed: ClosedDeskView | null = null;
  try {
    const client = await workspaceClient();
    view = approvalsPageView({ ok: true, records: await loadApprovals(client, session.workspaceId), sandbox: await workspaceSandbox(client, session.workspaceId) });
    const records = await loadClosedDrafts(client, session.workspaceId);
    const states = await loadOutcomeStates(client, session.workspaceId, records.map((r) => r.draft.id));
    closed = closedDeskView(records, states, { outcome: first(q?.outcome), draft: first(q?.draft) });
  } catch (e) {
    logFailure("/approvals", e);
    view = approvalsPageView({ ok: false });
    closed = null;
  }
  return (
    <main className="app-page">
      <h1>Approvals</h1>
      <p className="app-lede">{view.sentence}</p>
      {flash ? (
        <p className="app-error" role="alert">
          {flash}
        </p>
      ) : null}
      {closed?.pageNotice ? (
        <p className="outcome-notice" role="status">
          {closed.pageNotice}
        </p>
      ) : null}
      {view.state === "error" ? (
        <p className="app-error" role="alert">
          Something went wrong on our side, and nothing was changed.
        </p>
      ) : null}
      {view.action ? (
        <a className="app-button" href={view.action.href}>
          {view.action.label}
        </a>
      ) : null}
      <ul className="app-list">
        {view.rows.map((r) => (
          <li key={r.id} className="app-card">
            <h2>
              {r.person}: {r.purposeLabel} by {r.channelLabel}
            </h2>
            <p className="app-status">
              <StatusBadge kind={r.badge} />
            </p>
            <p>{r.gateResult}</p>
            {r.blockedReason ? (
              <p className="app-error" role="alert">
                {r.blockedReason}
              </p>
            ) : null}
            {r.subject ? <p>Subject: {r.subject}</p> : null}
            {r.text !== null && r.simulated ? (
              <p className="app-muted">
                <Simulated /> A Simulator wrote this draft.
              </p>
            ) : null}
            {r.text !== null ? <pre className="app-draft">{r.text}</pre> : null}
            {r.footer ? <p className="app-footer-text">{r.footer}</p> : null}
            {r.evidence.length > 0 ? (
              <details>
                <summary>Evidence used</summary>
                <ul className="app-factors">
                  {r.evidence.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              </details>
            ) : null}
            {r.reminder ? <p>{r.reminder}</p> : null}
            {r.canApprove ? (
              <form method="post" action="/api/approvals" className="auth-form">
                <input type="hidden" name="draftId" value={r.id} />
                {r.numbers ? (
                  <ApproveButton draftId={r.id} stored={{ ok: r.numbers.ok, tone: r.numbers.tone, message: r.numbers.message }} />
                ) : (
                  <button type="submit" name="action" value="approve">
                    Approve
                  </button>
                )}
              </form>
            ) : null}
            {r.handOver ? (
              <form method="post" action="/api/approvals" className="auth-form">
                <input type="hidden" name="draftId" value={r.id} />
                <p className="app-muted">{r.handOver.note}</p>
                {r.handOver.simulated ? (
                  <p>
                    <Simulated /> This is a demo copy: the person is made up, so the hand-over is a rehearsal.
                  </p>
                ) : null}
                <button type="submit" name="action" value="handover">
                  {r.handOver.label}
                </button>
              </form>
            ) : null}
            {r.canEdit && r.text !== null ? (
              <details>
                <summary>Edit</summary>
                <form method="post" action="/api/approvals" className="auth-form">
                  <input type="hidden" name="draftId" value={r.id} />
                  {r.subject !== null ? (
                    <label>
                      Subject
                      <input name="subject" defaultValue={r.subject} maxLength={200} />
                    </label>
                  ) : null}
                  {/* CR1-R38.2: the live number check runs on this box, debounced, against the draft's own sources. */}
                  <NumberCheckedBody
                    draftId={r.id}
                    defaultValue={r.text}
                    maxLength={MAX_BODY_CHARS}
                    initial={r.numbers ? { ok: r.numbers.ok, tone: r.numbers.tone, message: r.numbers.message } : { ok: true, tone: "leaf", message: "" }}
                  />
                </form>
              </details>
            ) : null}
            {r.canSkip ? (
              <form method="post" action="/api/approvals" className="auth-form">
                <input type="hidden" name="draftId" value={r.id} />
                <button type="submit" name="action" value="skip">
                  Skip
                </button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      {closed ? <ClosedDrafts view={closed} /> : null}
    </main>
  );
}
