// /admin Members and roles tab (CR-01 task 52.2, original task 38; CR1-R51.2, CR1-R51.3, AC-R1.4a, AC-R1.4b). Server
// component; the view-model is src/views/admin-members.ts.
//   * The members list: email (shown to the owner only), role pill, joined date, and "Make owner" or "Make staff" and "Remove",
//     each a POST form behind a confirm <details>, so nothing changes on one stray click and nothing needs script.
//   * Invite: an email and a role. The new link appears once in the copy island (InviteLink); open invites can be revoked.
//   * The permission matrix, read-only, worked out from the role checks the routes use.
// Posts go to /api/admin/members and /api/admin/invites, which answer this tab with fixed ?done= and ?error= codes. Styles:
// styles/pages/admin.css.
import { logFailure } from "../../src/web-log.ts";
import { isDemoCopy, membersStore } from "../../src/web-data.ts";
import { ROLE_OPTIONS, membersTabView, type MembersTabView } from "../../src/views/admin-members.ts";
import { InviteLink } from "./invite-link.tsx";
import { ResetLink } from "./reset-link.tsx";
import { LimitRefusalNotice } from "../limit-notices.tsx";
import type { AdminTabProps } from "./tab-props.ts";

function Confirm({ label, hidden, who, sentence, yes, action }: { label: string; hidden: Record<string, string>; who: string; sentence: string; yes: string; action: string }) {
  return (
    <details className="admin-confirm">
      <summary className="btn line sm">
        <span>
          {label}
          <span className="sr-suffix">: {who}</span>
        </span>
      </summary>
      <form method="post" action={action} className="card pad tint-bg2 admin-confirm-body">
        {Object.entries(hidden).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <p className="small">{sentence}</p>
        <button type="submit" className="btn primary sm">
          <span>
            {yes}
            <span className="sr-suffix">: {who}</span>
          </span>
        </button>
      </form>
    </details>
  );
}

export async function MembersTab({ session, query }: AdminTabProps) {
  let view: MembersTabView | null = null;
  try {
    const store = await membersStore();
    const [{ members, invites }, demo] = await Promise.all([store.list(session.workspaceId), isDemoCopy(session.workspaceId)]);
    view = membersTabView({ me: session.memberId, members, invites, demo, query });
  } catch (e) {
    logFailure("/admin members", e);
  }
  if (!view) {
    return (
      <section className="admin-section" aria-labelledby="admin-members-h">
        <h2 id="admin-members-h">Members and roles</h2>
        <p role="alert" className="app-error">
          The members could not be loaded right now. Nothing was changed. Try again in a moment.
        </p>
      </section>
    );
  }
  return (
    <section className="admin-section" aria-labelledby="admin-members-h">
      <div className="admin-section-head">
        <h2 id="admin-members-h">Members and roles</h2>
        <p className="muted">{view.sentence}</p>
      </div>
      {view.done ? (
        <p role="status" className="app-status">
          {view.done}
        </p>
      ) : null}
      {view.error ? (
        <p role="alert" className="app-error">
          {view.error}
        </p>
      ) : null}
      <LimitRefusalNotice session={session} error={query.error} />
      {view.demoNote ? <p className="card pad tint-sun small admin-demo-note">{view.demoNote}</p> : null}
      <InviteLink />
      <ResetLink />

      <section className="card pad admin-card" aria-labelledby="admin-member-list-h">
        <h3 id="admin-member-list-h">Members</h3>
        <ul className="admin-rows" data-list="members">
          {view.members.map((m) => (
            <li key={m.id} className="admin-row" data-member={m.who}>
              <div className="admin-row-main">
                <strong className="admin-who">{m.who}</strong>
                <span className="admin-row-tags">
                  {m.you ? <span className="pill plum">You</span> : null}
                  <span className={m.pill}>{m.roleLabel}</span>
                  <span className="small muted">Joined {m.joined}</span>
                </span>
              </div>
              <div className="admin-row-actions">
                <Confirm
                  label={m.roleAction.label}
                  who={m.who}
                  sentence={m.roleAction.confirm}
                  yes={`Yes, ${m.roleAction.label.toLowerCase()}`}
                  action="/api/admin/members"
                  hidden={{ action: "role", memberId: m.id, role: m.roleAction.role }}
                />
                <Confirm label="Remove" who={m.who} sentence={m.removeConfirm} yes="Yes, remove" action="/api/admin/members" hidden={{ action: "remove", memberId: m.id }} />
                {m.resetConfirm ? (
                  <Confirm label="Make a reset link" who={m.who} sentence={m.resetConfirm} yes="Yes, make a reset link" action="/api/auth/reset/issue" hidden={{ memberId: m.id }} />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid2 admin-invite-grid">
        <section className="card pad admin-card" aria-labelledby="admin-invite-h">
          <h3 id="admin-invite-h">Invite someone</h3>
          <p className="small muted">ActionPotential makes a link that works once, for 7 days. It sends nothing: you copy the link and send it yourself.</p>
          <form method="post" action="/api/admin/invites" className="admin-form">
            <input type="hidden" name="action" value="create" />
            <div className="field">
              <label htmlFor="admin-invite-email">Email</label>
              <input id="admin-invite-email" name="email" type="email" autoComplete="off" required maxLength={254} />
            </div>
            <div className="field">
              <label htmlFor="admin-invite-role">Role</label>
              <select id="admin-invite-role" name="role" defaultValue="staff" aria-describedby="admin-invite-role-hint">
                {ROLE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <ul id="admin-invite-role-hint" className="small muted admin-role-hints">
                {ROLE_OPTIONS.map((o) => (
                  <li key={o.value}>
                    <strong>{o.label}:</strong> {o.hint}
                  </li>
                ))}
              </ul>
            </div>
            <div className="admin-form-actions">
              <button type="submit" className="btn primary">
                Create invite link
              </button>
            </div>
          </form>
        </section>

        <section className="card pad admin-card" aria-labelledby="admin-open-invites-h">
          <h3 id="admin-open-invites-h">Open invites</h3>
          {view.invites.length === 0 ? (
            <p className="small muted">No invites are open. An invite stays here until it is used, revoked or 7 days old.</p>
          ) : (
            <ul className="admin-rows" data-list="invites">
              {view.invites.map((i) => (
                <li key={i.id} className="admin-row">
                  <div className="admin-row-main">
                    <strong className="admin-who">{i.email}</strong>
                    <span className="admin-row-tags">
                      <span className={i.pill}>{i.roleLabel}</span>
                      <span className="small muted">Works until {i.until}</span>
                    </span>
                  </div>
                  <div className="admin-row-actions">
                    <Confirm
                      label="Revoke"
                      who={i.email}
                      sentence={`Revoke the invite for ${i.email}? Its link stops working at once.`}
                      yes="Yes, revoke"
                      action="/api/admin/invites"
                      hidden={{ action: "revoke", inviteId: i.id }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card pad admin-card" aria-labelledby="admin-matrix-h">
        <h3 id="admin-matrix-h">What each role may do</h3>
        <p className="small muted">Read-only. These are the checks the App makes on every page and action.</p>
        {/* Focusable, so keyboard users can scroll the table when it is wider than a phone screen. */}
        <div className="admin-table-wrap" role="region" aria-label="Permission table" tabIndex={0}>
          <table className="admin-matrix">
            <thead>
              <tr>
                <th scope="col">Action</th>
                <th scope="col">Owner</th>
                <th scope="col">Staff</th>
              </tr>
            </thead>
            <tbody>
              {view.matrix.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.label}</th>
                  <td>
                    <span className={r.owner ? "pill leaf" : "pill plum"}>{r.owner ? "Yes" : "No"}</span>
                  </td>
                  <td>
                    <span className={r.staff ? "pill leaf" : "pill plum"}>{r.staff ? "Yes" : "No"}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  );
}
