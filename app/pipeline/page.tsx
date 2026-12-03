// /pipeline: the value flow funnel, search and chips, and the Kanban board (CR-01 tasks 22.1 and 22.2: CR1-R30, CR1-R31.2,
// CR1-R31.3, CR1-R31.5, CR1-R37.2; page spec D2). UNVERIFIED: Next.js is not installed here. The logic is in
// src/views/pipeline-board.ts; the reads are in src/views/pipeline-board-store.ts.
// Every filter is a GET form, so the page filters without script and the URL keeps `?stage=&chip=&q=`. Moves post to
// /api/opportunities/[id]/move, which answers 303 back here with `?moved=&deal=` or `?error=`.
// CR-02 W2-C6 (CR2-R20.5, CR2-R32.6): on AppPage (h1 "Pipeline: <sentence>", the quoted total and "Add a person" beside it);
// W2-C4 (CR2-R20.1): "Add a person" opens the quick lead drawer, and the empty board offers it beside "Add your first import".
import "../../styles/pages/pipeline.css";
import { logFailure } from "../../src/web-log.ts";
import { isDemoCopy, sessionOrRedirect, workspaceClient } from "../../src/web-data.ts";
import { loadBoard } from "../../src/views/pipeline-board-store.ts";
import { parseBoardFilters, pipelineBoardView, type BoardLoad } from "../../src/views/pipeline-board.ts";
import { DealCard } from "../../components/pipeline/deal-card.tsx";
import { BoardDnd } from "../../components/pipeline/board-dnd.tsx";
import { StatusBadge } from "../../components/shell.tsx";
import { AppPage } from "../../components/shell/app-page.tsx";
import { QuickLead, QuickLeadOpener } from "../../components/quick-lead/quick-lead.tsx";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

export default async function PipelinePage({ searchParams }: { searchParams?: Promise<Query> }) {
  const session = await sessionOrRedirect();
  const sp = (await searchParams) ?? {};
  const filters = parseBoardFilters(sp);
  let demo = false;
  try {
    demo = await isDemoCopy(session.workspaceId);
  } catch (e) {
    logFailure("/pipeline demo check", e);
  }
  let load: BoardLoad;
  try {
    load = await loadBoard(await workspaceClient(), session.workspaceId);
  } catch (e) {
    logFailure("/pipeline", e);
    load = { ok: false };
  }
  const movedDeal = one(sp.deal);
  const view = pipelineBoardView(load, filters, { role: session.role, demo }, { moved: one(sp.moved), deal: movedDeal, error: one(sp.error) });

  return (
    <AppPage
      kicker={view.kicker}
      title={view.sentence}
      className="pipeline-page"
      actions={
        <>
          {view.state === "ready" ? (
            <p className="pipeline-total">
              <span className="pipeline-total-value">{view.total.label}</span>
              <span className="small muted">Deals with a valid basis and a quote on record, in the columns shown.</span>
            </p>
          ) : null}
          <QuickLead />
          {/* CR2-R28.1 (W2-H3): the owner's CSV export. */}
          {session.role === "owner" ? (
            <form method="post" action="/api/exports/pipeline">
              <button type="submit" className="btn line">
                Download pipeline (CSV)
              </button>
            </form>
          ) : null}
        </>
      }
    >
      {view.notice ? (
        <p className="card pad tint-leaf pipeline-notice" role="status">
          {view.notice}
        </p>
      ) : null}
      {view.error ? (
        <p className="card pad tint-coral pipeline-notice" role="alert">
          {view.error}
        </p>
      ) : null}
      {view.state === "error" ? (
        <p className="card pad tint-coral pipeline-notice" role="alert">
          Something went wrong on our side, and nothing was changed.
        </p>
      ) : null}
      {view.action || view.addPerson ? (
        <div className="pipeline-empty-actions">
          {view.action ? (
            <a className="btn primary" href={view.action.href}>
              {view.action.label}
            </a>
          ) : null}
          {view.addPerson ? <QuickLeadOpener label={view.addPerson.label} /> : null}
        </div>
      ) : null}

      {view.state === "ready" ? (
        <>
          <section className="card pad pipeline-funnel" aria-labelledby="pipeline-funnel-h">
            <div className="pipeline-funnel-head">
              <div>
                <h2 id="pipeline-funnel-h">{view.funnel.title}</h2>
                <p className="small muted">{view.funnel.hint}</p>
              </div>
              <a className="btn line sm" href={view.funnel.showAll.href}>
                {view.funnel.showAll.label}
              </a>
            </div>
            <form method="get" action="/pipeline" className="funnel-ribbon">
              {view.funnel.hidden.map((h) => (
                <input key={h.name} type="hidden" name={h.name} value={h.value} />
              ))}
              {view.funnel.items.map((i) => (
                <button
                  key={i.id}
                  type="submit"
                  className="funnel-step"
                  data-stage={i.id}
                  // "All people" sends no stage, so it clears the stage and keeps the chip and the search.
                  name={i.id === "all" ? undefined : "stage"}
                  value={i.id === "all" ? undefined : i.id}
                  aria-pressed={i.pressed}
                >
                  {/* The space keeps the accessible name "Quoted 1" rather than "Quoted1". */}
                  <span className="funnel-label">{i.label}</span>{" "}
                  <span className="funnel-count">{i.count}</span>
                  <span className="funnel-bar" aria-hidden="true">
                    <span className={`funnel-fill w-${i.barPercent}`} />
                  </span>
                </button>
              ))}
            </form>
          </section>

          <section className="pipeline-tools" aria-labelledby="pipeline-tools-h">
            <h2 id="pipeline-tools-h" className="visually-hidden">
              Search and filters
            </h2>
            <form method="get" action="/pipeline" role="search" className="pipeline-search">
              {view.search.hidden.map((h) => (
                <input key={h.name} type="hidden" name={h.name} value={h.value} />
              ))}
              <label htmlFor="pipeline-q" className="field-label">
                {view.search.label}
              </label>
              <div className="pipeline-search-row">
                <input id="pipeline-q" type="search" name="q" defaultValue={view.search.value} maxLength={200} autoComplete="off" />
                <button type="submit" className="btn primary sm">
                  Search
                </button>
              </div>
            </form>
            <form method="get" action="/pipeline" className="pipeline-chips" aria-label="Filter the contacts">
              {view.chips.hidden.map((h) => (
                <input key={h.name} type="hidden" name={h.name} value={h.value} />
              ))}
              {view.chips.items.map((c) => (
                <button key={c.id} type="submit" className="chip" name={c.id === "all" ? undefined : "chip"} value={c.id === "all" ? undefined : c.id} aria-pressed={c.pressed}>
                  {c.label}
                </button>
              ))}
            </form>
          </section>

          {view.noMatch ? (
            <p className="pipeline-nomatch">
              {view.noMatch.text} <a href={view.noMatch.href}>{view.noMatch.label}</a>
            </p>
          ) : null}

          {view.minors ? (
            <section className="card pad pipeline-minors" aria-labelledby="pipeline-minors-h">
              <h2 id="pipeline-minors-h">{view.minors.title}</h2>
              <p className="small muted">{view.minors.sentence}</p>
              {view.minors.items.length > 0 ? (
                <ul className="pipeline-minor-list">
                  {view.minors.items.map((m) => (
                    <li key={m.key}>
                      <strong>{m.href ? <a href={m.href}>{m.title}</a> : m.title}</strong> <StatusBadge kind="minor_guardian" detail={m.badgeDetail} />
                      <span className="small muted"> {m.reason}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}

          <div className="pipeline-board" data-board="" role="region" aria-label="Deal board" tabIndex={0}>
            {view.columns.map((col) => (
              <section
                key={col.id}
                className="pipeline-column"
                aria-labelledby={`pipeline-col-${col.id}`}
                data-column={col.id}
                data-drop-stage={col.dropStage ?? ""}
                data-drop-refusal={col.dropRefusal ?? undefined}
              >
                <header className="pipeline-column-head">
                  <h2 id={`pipeline-col-${col.id}`}>
                    {col.label} <span className="pipeline-count">({col.count})</span>
                  </h2>
                  <p className="small mono pipeline-column-sum">{col.sumLabel}</p>
                </header>
                {col.cards.length > 0 ? (
                  <ul className="pipeline-cards">
                    {col.cards.map((card) => (
                      <DealCard key={card.id} card={card} back={view.back} moved={view.notice !== null && card.id === movedDeal} />
                    ))}
                  </ul>
                ) : (
                  <p className="small muted pipeline-empty">{col.empty}</p>
                )}
              </section>
            ))}
          </div>
          <BoardDnd />
        </>
      ) : null}
    </AppPage>
  );
}
