// /approvals (task 16.5). UNVERIFIED: Next.js is not installed here. The logic is in src/views/approvals.ts.
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient, sessionOrRedirect } from "../../src/web-data.ts";
import { loadApprovals, workspaceSandbox } from "../../src/views/approvals-store.ts";
import { Simulated, StatusBadge } from "../../components/shell.tsx";
import { approvalErrorMessage, approvalsPageView } from "../../src/views/approvals.ts";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage({ searchParams }: { searchParams?: Promise<{ error?: string | string[] }> }) {
  const session = await sessionOrRedirect();
  const q = await searchParams;
  const flash = approvalErrorMessage(Array.isArray(q?.error) ? q?.error[0] : q?.error);
  let view;
  try {
    const client = await workspaceClient();
    view = approvalsPageView({ ok: true, records: await loadApprovals(client, session.workspaceId), sandbox: await workspaceSandbox(client, session.workspaceId) });
  } catch (e) {
    logFailure("/approvals", e);
    view = approvalsPageView({ ok: false });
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
                <button type="submit" name="action" value="approve">
                  Approve
                </button>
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
                  <label>
                    Message
                    <textarea name="body" defaultValue={r.text} required maxLength={5000} rows={8} />
                  </label>
                  <button type="submit" name="action" value="edit">
                    Save changes
                  </button>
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
    </main>
  );
}
