// /revival as the Deal_Autopsy (task 23.5; CR-01 tasks 28.1 to 28.4: CR1-R35 Revival lens, CR1-R36.1 to CR1-R36.5,
// CR1-R37.1 to CR1-R37.3; page spec D4). UNVERIFIED: Next.js is not installed here. The logic is in src/views/deal-autopsy.ts
// (cards, preflight, protected people) and src/views/revival.ts (candidates, the h1 sentence and the Revive action); the reads
// are in src/views/revival-store.ts. The lens is a GET value (`?lens=sales|audit`), so the switch is two links.
import "../../styles/pages/revival.css";
import { logFailure } from "../../src/web-log.ts";
import { isDemoCopy, sessionOrRedirect, workspaceClient } from "../../src/web-data.ts";
import { loadAutopsyData } from "../../src/views/revival-store.ts";
import { reviveErrorMessage } from "../../src/views/revival.ts";
import { dealAutopsyPageView, parseLens, type DealAutopsyPageView } from "../../src/views/deal-autopsy.ts";
import { Simulated } from "../../components/shell.tsx";
import { ArrowMarkerDefs } from "../../components/revival/seismograph.tsx";
import { AutopsyCard } from "../../components/revival/autopsy-card.tsx";
import { ProtectedPeople } from "../../components/revival/protected-people.tsx";

export const dynamic = "force-dynamic";

type Param = string | string[] | undefined;

export default async function RevivalPage({ searchParams }: { searchParams?: Promise<{ error?: Param; lens?: Param }> }) {
  const session = await sessionOrRedirect();
  const q = await searchParams;
  const flash = reviveErrorMessage(Array.isArray(q?.error) ? q?.error[0] : q?.error);
  const lens = parseLens(q?.lens);
  let demo = false;
  try {
    demo = await isDemoCopy(session.workspaceId);
  } catch (e) {
    logFailure("/revival demo check", e);
  }
  const viewer = { role: session.role, demo, lens };
  let view: DealAutopsyPageView;
  try {
    view = dealAutopsyPageView({ ok: true, data: await loadAutopsyData(await workspaceClient(), session.workspaceId) }, viewer);
  } catch (e) {
    logFailure("/revival", e);
    view = dealAutopsyPageView({ ok: false }, viewer);
  }
  return (
    <main className="ap-wrap revival-page">
      <ArrowMarkerDefs />
      <header className="revival-head">
        <div className="revival-head-text">
          {/* The kicker sits inside the h1 so the heading names the page before the sentence; the hidden colon keeps them apart. */}
          <h1 className="revival-title">
            <span className="kicker">{view.kicker}</span>
            <span className="visually-hidden">: </span>
            <span className="revival-sentence">{view.sentence}</span>
          </h1>
          {demo ? (
            <p className="revival-sim">
              <Simulated /> <span className="small muted">drafts in this demo copy</span>
            </p>
          ) : null}
        </div>
        <nav className="ap-seg lens-switch" aria-label="Lens">
          {view.lens.map((l) => (
            <a key={l.id} className="ap-seg-btn" href={l.href} aria-current={l.current ? "true" : undefined}>
              {l.label}
            </a>
          ))}
        </nav>
      </header>

      {flash ? (
        <p className="card pad tint-coral revival-notice" role="alert">
          {flash}
        </p>
      ) : null}
      {view.state === "error" ? (
        <p className="card pad tint-coral revival-notice" role="alert">
          Something went wrong on our side, and nothing was changed.
        </p>
      ) : null}
      {view.action ? (
        <p>
          <a className="btn primary" href={view.action.href}>
            {view.action.label}
          </a>
        </p>
      ) : null}

      {view.cards.length > 0 ? (
        <ul className="autopsy-list">
          {view.cards.map((c) => (
            <li key={c.opportunityId} className="card pad-lg seam-card autopsy-card">
              <AutopsyCard card={c} />
            </li>
          ))}
        </ul>
      ) : null}

      {view.protected.count > 0 ? <ProtectedPeople view={view.protected} /> : null}
    </main>
  );
}
