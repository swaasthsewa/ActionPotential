// /approvals/compose?person=<id> (CR-02 W2-B4; CR2-R19.1): the desk's own page for the manual composer, until the person
// page mounts it (zone ZC, W2-C5). Save goes to POST /api/drafts/compose, which answers 303 to /approvals?done=composed, where
// the new draft waits. UNVERIFIED under Next.js; the logic is in src/views/composer.ts and src/modules/drafts/compose-*.ts.
import "../../../styles/pages/approvals.css";
import { sessionOrRedirect } from "../../../src/web-data.ts";
import { AppPage } from "../../../components/shell/app-page.tsx";
import { ComposerPanel } from "../../../components/approvals/composer-panel.tsx";
import { COMPOSER_PAGE, composeErrorMessage } from "../../../src/modules/drafts/compose-form.ts";

export const dynamic = "force-dynamic";

type Param = string | string[] | undefined;
const first = (v: Param): string | undefined => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ComposePage({ searchParams }: { searchParams?: Promise<{ person?: Param; error?: Param }> }) {
  const session = await sessionOrRedirect();
  const q = await searchParams;
  const person = first(q?.person);
  const error = composeErrorMessage(first(q?.error));
  return (
    <AppPage
      kicker="Approvals"
      title="New draft"
      lede="Write a message for one person. It waits on the Approval desk until you approve it. Nothing is sent by ActionPotential."
      className="approvals-page"
      actions={
        <a className="app-button" href="/approvals">
          Back to the desk
        </a>
      }
    >
      {person && UUID.test(person) ? (
        <ComposerPanel workspaceId={session.workspaceId} personId={person.toLowerCase()} back={COMPOSER_PAGE} error={error} />
      ) : (
        <section className="card pad">
          <p>Choose who the message is for first. Open a person from People and choose Draft message.</p>
          <a className="app-button" href="/people">
            Open People
          </a>
        </section>
      )}
    </AppPage>
  );
}
