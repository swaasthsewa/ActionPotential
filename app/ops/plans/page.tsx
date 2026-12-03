// /ops/plans, the operator console Plans and pricing tab (CR-01 task 62.1; CR1-R55.1, CR1-R55.2, CR1-R55.4). Every plan by
// display order with its versions newest first: state, prices in whole rupees excluding GST, the features /pricing shows, the
// limits with value and mode, and how many workspaces are on each version. A draft can be edited, published or retired; a
// published version is edited as a new draft version and can be retired; "Move up" and "Move down" set the display order;
// "Create a plan" makes version 1 as a draft. Every form posts to /api/ops/plans (src/ops/console-actions.ts) and comes back
// with a fixed code. Data through the ap_ops pool only (plans and ops_workspace_summary). Logic in src/views/ops-plans.ts.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import { PLAN_FEATURE_MAX_CHARS, PLAN_MAX_FEATURES } from "../../../src/ops/pg-store.ts";
import { DESCRIPTION_MAX, NAME_MAX, PRICE_MAX_DIGITS } from "../../../src/ops/console-forms.ts";
import { logFailure } from "../../../src/web-log.ts";
import { firstParam } from "../../../src/views/ops-format.ts";
import { plansView, type PlanFormValues, type PlansView, type PlanVersionView } from "../../../src/views/ops-plans.ts";
import { LoadFailed, OpsHead, Notices } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

type Search = { notice?: string | string[]; error?: string | string[] };

const ACTION = "/api/ops/plans";

/** The name, description, prices and features fields, shared by "Create a plan" and "Edit draft". */
function PlanFields({ idBase, values }: { idBase: string; values: PlanFormValues }) {
  return (
    <>
      <div className="field">
        <label htmlFor={`${idBase}-name`}>Name</label>
        <input id={`${idBase}-name`} name="name" required maxLength={NAME_MAX.plan} defaultValue={values.name} />
      </div>
      <div className="field">
        <label htmlFor={`${idBase}-description`}>One-line description</label>
        <input id={`${idBase}-description`} name="description" maxLength={DESCRIPTION_MAX.plan} defaultValue={values.description} />
      </div>
      <div className="field">
        <label htmlFor={`${idBase}-monthly`}>Monthly price, whole rupees excluding GST</label>
        <input
          id={`${idBase}-monthly`}
          name="monthly"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={PRICE_MAX_DIGITS}
          defaultValue={values.monthly}
          aria-describedby={`${idBase}-price-hint`}
        />
      </div>
      <div className="field">
        <label htmlFor={`${idBase}-yearly`}>Yearly price, whole rupees excluding GST</label>
        <input
          id={`${idBase}-yearly`}
          name="yearly"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={PRICE_MAX_DIGITS}
          defaultValue={values.yearly}
          aria-describedby={`${idBase}-price-hint`}
        />
      </div>
      <p id={`${idBase}-price-hint`} className="small muted ops-form-wide">
        Digits only, no commas or paise. Leave a price blank for no price.
      </p>
      <div className="field ops-form-wide">
        <label htmlFor={`${idBase}-features`}>Features shown on /pricing, one per line</label>
        <textarea id={`${idBase}-features`} name="features" rows={4} defaultValue={values.features} aria-describedby={`${idBase}-features-hint`} />
        <p id={`${idBase}-features-hint`} className="small muted">
          At most {PLAN_MAX_FEATURES} lines of {PLAN_FEATURE_MAX_CHARS} characters each.
        </p>
      </div>
    </>
  );
}

function VersionCard({ v }: { v: PlanVersionView }) {
  const hid = `plan-${v.id}-h`;
  return (
    <article className="card pad stack ops-version" aria-labelledby={hid} data-plan-id={v.id} data-plan-code={v.code} data-version={v.version} data-state={v.state}>
      <div className="ops-version-head">
        <h3 id={hid}>{v.title}</h3>
        <span className={v.pill}>{v.stateLabel}</span>
      </div>
      {v.description ? <p>{v.description}</p> : null}
      <dl className="ops-facts">
        <div>
          <dt>Code</dt>
          <dd className="mono">{v.code}</dd>
        </div>
        <div>
          <dt>Monthly price</dt>
          <dd>{v.monthly}</dd>
        </div>
        <div>
          <dt>Yearly price</dt>
          <dd>{v.yearly}</dd>
        </div>
        <div>
          <dt>In use</dt>
          <dd>{v.inUse}</dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd>{v.created}</dd>
        </div>
      </dl>
      <div>
        <h4 className="ops-subhead">Features</h4>
        {v.features.length === 0 ? (
          <p className="small muted">No features listed.</p>
        ) : (
          <ul className="ops-features">
            {v.features.map((f, i) => (
              <li key={`${i}-${f}`}>{f}</li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h4 className="ops-subhead">Limits</h4>
        {v.limits.length > 0 ? (
          <ul className="ops-limit-list">
            {v.limits.map((l) => (
              <li key={l.key} data-limit={l.key}>
                <strong>{l.label}:</strong> {l.value}, {l.mode.toLowerCase()}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="small muted">
          {v.limitsNote} {v.canEdit ? "Set the limits of this draft on the Limits tab." : null}
        </p>
      </div>
      <div className="cluster ops-actions">
        {v.canPublish ? (
          <form method="post" action={ACTION}>
            <input type="hidden" name="action" value="publish" />
            <input type="hidden" name="planId" value={v.id} />
            <button type="submit" className="btn primary sm">
              Publish {v.title}
            </button>
          </form>
        ) : null}
        {v.canNewVersion ? (
          <form method="post" action={ACTION}>
            <input type="hidden" name="action" value="new_version" />
            <input type="hidden" name="planId" value={v.id} />
            <button type="submit" className="btn line sm">
              Edit {v.title} as a new draft version
            </button>
          </form>
        ) : null}
        {v.canRetire ? (
          <details className="ops-confirm">
            <summary className="btn line sm">Retire {v.title}</summary>
            <form method="post" action={ACTION} className="card pad tint-bg2 ops-confirm-body">
              <input type="hidden" name="action" value="retire" />
              <input type="hidden" name="planId" value={v.id} />
              <p>
                Retire {v.title}? It can no longer be assigned{v.state === "published" ? " and leaves /pricing" : ""}. Workspaces on it keep it until you assign
                another plan.
              </p>
              <button type="submit" className="btn line sm">
                Yes, retire it
              </button>
            </form>
          </details>
        ) : null}
      </div>
      {v.canEdit ? (
        <details className="ops-edit">
          <summary className="btn line sm">Edit draft {v.title}</summary>
          <form method="post" action={ACTION} className="ops-form card pad tint-bg2">
            <input type="hidden" name="action" value="edit" />
            <input type="hidden" name="planId" value={v.id} />
            <PlanFields idBase={`edit-${v.id}`} values={v.form} />
            <div className="ops-form-wide">
              <button type="submit" className="btn primary">
                Save draft
              </button>
            </div>
          </form>
        </details>
      ) : null}
    </article>
  );
}

function MoveForm({ code, direction, name }: { code: string; direction: "up" | "down"; name: string }) {
  return (
    <form method="post" action={ACTION}>
      <input type="hidden" name="action" value="move" />
      <input type="hidden" name="code" value={code} />
      <input type="hidden" name="direction" value={direction} />
      <button type="submit" className="btn line sm">
        Move {name} {direction}
      </button>
    </form>
  );
}

export default async function OpsPlansPage({ searchParams }: { searchParams?: Promise<Search> }) {
  await requireOperator();
  const params = await searchParams;
  const query = { notice: firstParam(params?.notice), error: firstParam(params?.error) };
  let view: PlansView | null = null;
  try {
    const store = await opsReadStore();
    const [plans, summary] = await Promise.all([store.plans(), store.workspaceSummary()]);
    view = plansView(plans, summary, query);
  } catch (e) {
    logFailure("/ops/plans", e);
  }
  return (
    <main className="ops-page">
      <OpsHead
        title="Plans and pricing"
        lede="The plans with their versions, prices, features and limits. A published version never changes: editing it makes a new draft version, and workspaces keep their version until you assign another."
      />
      {view === null ? (
        <LoadFailed>The plans could not be read right now. Try again in a moment.</LoadFailed>
      ) : (
        <>
          <Notices notice={view.notice} error={view.error} />
          <p>{view.sentence}</p>
          {view.empty ? <p className="card pad tint-bg2">{view.empty}</p> : null}
          {view.groups.map((g) => (
            <section key={g.code} className="card pad-lg stack ops-plan-group" aria-labelledby={`plan-group-${g.code}-h`} data-plan-code={g.code}>
              <div className="ops-version-head">
                <h2 id={`plan-group-${g.code}-h`}>{g.name}</h2>
                <div className="cluster ops-actions">
                  {g.first ? null : <MoveForm code={g.code} direction="up" name={g.name} />}
                  {g.last ? null : <MoveForm code={g.code} direction="down" name={g.name} />}
                </div>
              </div>
              {g.versions.map((v) => (
                <VersionCard key={v.id} v={v} />
              ))}
            </section>
          ))}
        </>
      )}
      <section className="card pad-lg stack" aria-labelledby="plan-create-h">
        <h2 id="plan-create-h">Create a plan</h2>
        <p className="small muted">The plan starts as a draft, version 1, at the end of the list, with no limits. Set its limits on the Limits tab, then publish it here.</p>
        <form method="post" action={ACTION} className="ops-form">
          <input type="hidden" name="action" value="create" />
          <div className="field">
            <label htmlFor="new-plan-code">Code</label>
            <input id="new-plan-code" name="code" required maxLength={32} pattern="[a-z][a-z0-9_]{1,31}" aria-describedby="new-plan-code-hint" />
            <p id="new-plan-code-hint" className="small muted">
              Lower-case letters, digits and underscores, starting with a letter. It cannot change later.
            </p>
          </div>
          <PlanFields idBase="new-plan" values={{ name: "", description: "", monthly: "", yearly: "", features: "" }} />
          <div className="ops-form-wide">
            <button type="submit" className="btn primary">
              Create plan
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
