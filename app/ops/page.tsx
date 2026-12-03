// /ops, the operator console landing page (CR-01 task 56.2; CR1-R53.1, CR1-R53.2). Who is signed in, sign-out, and one
// heading per tab (src/ops/tabs.ts); the tab pages are app/ops/<slug>/page.tsx.
import { requireOperator } from "../../src/ops/ops-server.ts";
import { OPS_TABS, opsTabHref } from "../../src/ops/tabs.ts";

export const dynamic = "force-dynamic";

export default async function OpsHome() {
  const operator = await requireOperator();
  return (
    <main className="ops-page">
      <h1>Operator console</h1>
      <p className="ops-lede">
        Signed in as <strong>{operator.email}</strong>
      </p>
      <form method="post" action="/api/ops/signout">
        <button className="btn line" type="submit">
          Sign out
        </button>
      </form>
      <ul className="ops-tab-list">
        {OPS_TABS.map((t) => (
          <li key={t.slug} className="card pad">
            <h2>
              <a href={opsTabHref(t)}>{t.label}</a>
            </h2>
          </li>
        ))}
      </ul>
    </main>
  );
}
