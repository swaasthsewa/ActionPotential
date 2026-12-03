// /ops/service-charges, the operator console Service charges tab (CR-01 task 65.1; CR1-R58.1, CR1-R58.3). The catalogue of
// flat charges with kind, price in whole rupees excluding GST and state; create, edit, publish and retire, each posting to
// /api/ops/service-charges (src/ops/console-actions.ts). A published charge is added to a workspace on the Workspaces tab,
// with its price copied then. Data through the ap_ops pool only (service_charges). Logic in src/views/ops-charges.ts.
import { requireOperator } from "../../../src/ops/ops-server.ts";
import { opsReadStore } from "../../../src/ops/ops-db.ts";
import { DESCRIPTION_MAX, NAME_MAX, PRICE_MAX_DIGITS } from "../../../src/ops/console-forms.ts";
import type { ChargeKind } from "../../../src/ops/pg-store.ts";
import { logFailure } from "../../../src/web-log.ts";
import { firstParam } from "../../../src/views/ops-format.ts";
import { chargesView, KIND_CHOICES, type ChargesView, type ChargeView } from "../../../src/views/ops-charges.ts";
import { LoadFailed, Notices, OpsHead } from "../../../components/ops/ops-parts.tsx";

export const dynamic = "force-dynamic";

type Search = { notice?: string | string[]; error?: string | string[] };

const ACTION = "/api/ops/service-charges";

function ChargeFields({ idBase, values }: { idBase: string; values: { name: string; description: string; kind: ChargeKind | ""; price: string } }) {
  return (
    <>
      <div className="field">
        <label htmlFor={`${idBase}-name`}>Name</label>
        <input id={`${idBase}-name`} name="name" required maxLength={NAME_MAX.charge} defaultValue={values.name} />
      </div>
      <div className="field">
        <label htmlFor={`${idBase}-kind`}>Kind</label>
        <select id={`${idBase}-kind`} name="kind" required defaultValue={values.kind}>
          {values.kind === "" ? (
            <option value="" disabled>
              Choose a kind
            </option>
          ) : null}
          {KIND_CHOICES.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
      </div>
      <div className="field ops-form-wide">
        <label htmlFor={`${idBase}-description`}>Description</label>
        <input id={`${idBase}-description`} name="description" maxLength={DESCRIPTION_MAX.charge} defaultValue={values.description} />
      </div>
      <div className="field">
        <label htmlFor={`${idBase}-price`}>Price, whole rupees excluding GST</label>
        <input
          id={`${idBase}-price`}
          name="price"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={PRICE_MAX_DIGITS}
          defaultValue={values.price}
          aria-describedby={`${idBase}-price-hint`}
        />
        <p id={`${idBase}-price-hint`} className="small muted">
          Digits only. Leave it blank while the price is not set; a charge is published with a price.
        </p>
      </div>
    </>
  );
}

function ChargeCard({ c }: { c: ChargeView }) {
  const hid = `charge-${c.id}-h`;
  return (
    <article className="card pad stack ops-version" aria-labelledby={hid} data-charge-code={c.code} data-state={c.state}>
      <div className="ops-version-head">
        <h2 id={hid}>{c.name}</h2>
        <span className={c.pill}>{c.stateLabel}</span>
      </div>
      {c.description ? <p>{c.description}</p> : null}
      <dl className="ops-facts">
        <div>
          <dt>Code</dt>
          <dd className="mono">{c.code}</dd>
        </div>
        <div>
          <dt>Kind</dt>
          <dd>{c.kindLabel}</dd>
        </div>
        <div>
          <dt>Price</dt>
          <dd>{c.price}</dd>
        </div>
      </dl>
      <div className="cluster ops-actions">
        {c.canPublish ? (
          <form method="post" action={ACTION}>
            <input type="hidden" name="action" value="publish" />
            <input type="hidden" name="chargeId" value={c.id} />
            <button type="submit" className="btn primary sm">
              Publish {c.name}
            </button>
          </form>
        ) : null}
        {c.canRetire ? (
          <details className="ops-confirm">
            <summary className="btn line sm">Retire {c.name}</summary>
            <form method="post" action={ACTION} className="card pad tint-bg2 ops-confirm-body">
              <input type="hidden" name="action" value="retire" />
              <input type="hidden" name="chargeId" value={c.id} />
              <p>Retire {c.name}? It can no longer be added to a workspace. Charges already added stay as they are.</p>
              <button type="submit" className="btn line sm">
                Yes, retire it
              </button>
            </form>
          </details>
        ) : null}
      </div>
      {c.canEdit ? (
        <details className="ops-edit">
          <summary className="btn line sm">Edit {c.name}</summary>
          <form method="post" action={ACTION} className="ops-form card pad tint-bg2">
            <input type="hidden" name="action" value="edit" />
            <input type="hidden" name="chargeId" value={c.id} />
            <ChargeFields idBase={`edit-${c.id}`} values={c.form} />
            <div className="ops-form-wide">
              <button type="submit" className="btn primary">
                Save {c.name}
              </button>
            </div>
          </form>
        </details>
      ) : null}
    </article>
  );
}

export default async function OpsServiceChargesPage({ searchParams }: { searchParams?: Promise<Search> }) {
  await requireOperator();
  const params = await searchParams;
  let view: ChargesView | null = null;
  try {
    view = chargesView(await (await opsReadStore()).serviceCharges(), { notice: firstParam(params?.notice), error: firstParam(params?.error) });
  } catch (e) {
    logFailure("/ops/service-charges", e);
  }
  return (
    <main className="ops-page">
      <OpsHead
        title="Service charges"
        lede="Flat charges for work done for a workspace: one-time, monthly or per event, in whole rupees excluding GST. A charge added to a workspace keeps the price it was added at."
      />
      {view === null ? (
        <LoadFailed>The service charges could not be read right now. Try again in a moment.</LoadFailed>
      ) : (
        <>
          <Notices notice={view.notice} error={view.error} />
          <p>{view.sentence}</p>
          {view.empty ? <p className="card pad tint-bg2">{view.empty}</p> : null}
          <div className="ops-card-list">
            {view.charges.map((c) => (
              <ChargeCard key={c.id} c={c} />
            ))}
          </div>
        </>
      )}
      <section className="card pad-lg stack" aria-labelledby="charge-create-h">
        <h2 id="charge-create-h">Create a service charge</h2>
        <form method="post" action={ACTION} className="ops-form">
          <input type="hidden" name="action" value="create" />
          <div className="field">
            <label htmlFor="new-charge-code">Code</label>
            <input id="new-charge-code" name="code" required maxLength={32} pattern="[a-z][a-z0-9_]{1,31}" aria-describedby="new-charge-code-hint" />
            <p id="new-charge-code-hint" className="small muted">
              Lower-case letters, digits and underscores, starting with a letter. It cannot change later.
            </p>
          </div>
          <ChargeFields idBase="new-charge" values={{ name: "", description: "", kind: "", price: "" }} />
          <div className="ops-form-wide">
            <button type="submit" className="btn primary">
              Create service charge
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
