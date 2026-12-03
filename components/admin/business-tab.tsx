// /admin Business details tab (CR-02 task W2-J6; CR2-R30.3, CR2-P3): the business's own phone numbers, email addresses, GSTIN
// and product codes, which a draft may mention without a source. Server component, plain form posts (no script needed): each
// add or remove posts to /api/admin/business, which answers /admin?tab=business with a fixed ?saved= or ?error= code. The page
// has already checked that the session is the owner. Logic in src/views/admin-business.ts; the store is
// src/ops/own-workspace-pg.ts on the Web's workspace client. Styles: styles/pages/admin.css (.admin-own-*).
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient } from "../../src/web-data.ts";
import { createPgOwnWorkspaceStore } from "../../src/ops/own-workspace-pg.ts";
import { BUSINESS_ACTION, BUSINESS_INTRO, businessNotice, businessView, type BusinessTabView } from "../../src/views/admin-business.ts";
import type { AdminTabProps } from "./tab-props.ts";

async function load(workspaceId: string): Promise<BusinessTabView | null> {
  try {
    return businessView(await createPgOwnWorkspaceStore(await workspaceClient()).listOwn(workspaceId));
  } catch (e) {
    logFailure("/admin business details", e);
    return null;
  }
}

export async function BusinessTab({ session, query }: AdminTabProps) {
  const view = await load(session.workspaceId);
  const notice = businessNotice(query);
  return (
    <section className="admin-section" aria-labelledby="admin-business-h" data-tab="business">
      <div className="admin-section-head">
        <h2 id="admin-business-h">Business details</h2>
        <p className="muted">{BUSINESS_INTRO}</p>
      </div>
      {notice ? (
        <p role={notice.kind} className={`card pad ${notice.kind === "alert" ? "tint-coral" : "tint-leaf"}`}>
          {notice.text}
        </p>
      ) : null}
      {view === null ? (
        <p role="alert" className="card pad tint-coral">
          The business details could not be loaded right now. Nothing was changed. Try again in a moment.
        </p>
      ) : (
        <>
          <p className="small">{view.sentence}</p>
          <div className="admin-own-grid">
            {view.sections.map((s) => {
              const field = `own-${s.kind}`;
              return (
                <section key={s.kind} className="card pad-lg stack admin-card" aria-labelledby={`${field}-h`} data-own-kind={s.kind}>
                  <h3 id={`${field}-h`}>{s.heading}</h3>
                  {s.items.length === 0 ? (
                    <p className="small muted">{s.empty}</p>
                  ) : (
                    <ul className="admin-own-list" aria-label={s.heading}>
                      {s.items.map((it) => (
                        <li key={it.id} className="admin-own-item">
                          <span className="mono admin-own-value">{it.display}</span>
                          <form method="post" action={BUSINESS_ACTION}>
                            <input type="hidden" name="action" value="remove" />
                            <input type="hidden" name="id" value={it.id} />
                            <button type="submit" className="btn line sm">
                              Remove<span className="visually-hidden"> {it.display}</span>
                            </button>
                          </form>
                        </li>
                      ))}
                    </ul>
                  )}
                  {s.canAdd ? (
                    <form method="post" action={BUSINESS_ACTION} className="admin-own-add">
                      <input type="hidden" name="action" value="add" />
                      <input type="hidden" name="kind" value={s.kind} />
                      <div className="field">
                        <label htmlFor={field}>{s.label}</label>
                        <input
                          id={field}
                          name="value"
                          type={s.inputType}
                          required
                          maxLength={s.maxLength}
                          autoComplete="off"
                          spellCheck={false}
                          aria-describedby={`${field}-hint`}
                        />
                        <p id={`${field}-hint`} className="small muted">
                          {s.hint}
                        </p>
                      </div>
                      <div>
                        <button type="submit" className="btn primary sm">
                          Add
                          <span className="visually-hidden"> to {s.heading.toLowerCase()}</span>
                        </button>
                      </div>
                    </form>
                  ) : (
                    <p className="small muted">This list is full. Remove an entry to add another.</p>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
