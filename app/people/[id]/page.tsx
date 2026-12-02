// /people/[id] (task 23.3; CR-01 tasks 24.1, 25.2, 25.3, 26.1, 27.1: CR1-R33, CR1-R34a, CR1-R34, CR1-R35, AC-R46.5; page spec D3).
// UNVERIFIED: Next.js is not installed here. The logic is in src/views/people.ts (the Timeline), src/views/stitch.ts (the
// Stitch_Board and the lens) and src/views/card-xray.ts (the card); the reads are loadPersonDetail and loadStitch.
// Order: the D3 header, the Stitch_Board with its lens panel (?lens=sales|audit, kept in the URL), the card X-ray when the
// person has a card, then the Timeline with its Evidence. A person who withdrew or was erased shows the status alone (AC-R12.4a).
// Notices and refusals arrive as fixed codes (?unstitched=1, ?gate=, ?card=confirmed, ?error=) mapped to fixed text here.
import "../../../styles/pages/person.css";
import "../../../components/review-screens.css";
import { logFailure } from "../../../src/web-log.ts";
import { notFound } from "next/navigation";
import { consentDeps, isDemoCopy, workspaceClient, sessionOrRedirect } from "../../../src/web-data.ts";
import { loadPersonDetail } from "../../../src/views/people-store.ts";
import { personDetailView } from "../../../src/views/people.ts";
import { loadStitch, loadStitchAudit } from "../../../src/views/stitch-store.ts";
import { auditLensView, lensLinks, parseLens, stitchView, type AuditLensView, type StitchRecord, type StitchView } from "../../../src/views/stitch.ts";
import { unstitchErrorMessage, unstitchedNotice } from "../../../src/views/unstitch.ts";
import { gateTestErrorMessage, gateTestNotice } from "../../../src/views/gate-test.ts";
import { cardReviewErrorMessage } from "../../../src/views/card-review.ts";
import { createLedgerVerifier } from "../../../src/modules/consent/verifier/index.ts";
import { Simulated, StatusBadge } from "../../../components/shell.tsx";
import { StitchBoard } from "../../../components/stitch/stitch-board.tsx";
import { NoticeToast } from "../../../components/stitch/notice-toast.tsx";
import type { CardXrayProps } from "../../../components/cards/card-xray.tsx";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
const CARD_CONFIRMED = "Card confirmed: the raw photo was deleted.";

/** The card X-ray's props for the person's card, or null when they have none. */
function xrayOf(rec: StitchRecord): Omit<CardXrayProps, "activeField"> | null {
  const c = rec.card;
  if (!c) return null;
  const reviewable = c.reviewedAt === null && c.card !== null;
  return {
    captureId: c.captureId,
    card: c.reviewedAt === null ? c.card : null,
    fields: c.fields,
    imageSrc: c.hasPhoto ? `/api/captures/${encodeURIComponent(c.captureId)}/image` : null,
    // "Simulated card regions": only while a Simulator's reading (with its regions) is on screen.
    simulated: c.simulated && reviewable,
    mode: reviewable ? "review" : "view",
    back: `/people/${rec.personId}`,
    note: c.reviewedAt !== null ? "Confirmed by a member: the raw photo was deleted." : c.card === null ? "Saved without a photo to check against." : null,
  };
}

export default async function PersonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Query> }) {
  const session = await sessionOrRedirect();
  const { id } = await params;
  const sp = (await searchParams) ?? {};
  const lens = parseLens(one(sp.lens));
  let view;
  try {
    view = personDetailView(await loadPersonDetail(await workspaceClient(), session.workspaceId, id));
  } catch (e) {
    logFailure("/people/[id]", e);
    view = personDetailView({ ok: false });
  }
  if (view.state === "missing") notFound();
  const card = view.card;

  let rec: StitchRecord | null = null;
  let stitch: StitchView | null = null;
  let audit: AuditLensView | null = null;
  if (view.state === "ready") {
    try {
      const client = await workspaceClient();
      const demo = await isDemoCopy(session.workspaceId);
      rec = await loadStitch(client, session.workspaceId, id);
      if (rec) {
        stitch = stitchView(rec, { role: session.role, demo });
        if (lens === "audit") {
          const { store, keys } = await consentDeps();
          const verifier = createLedgerVerifier({ store, keys });
          audit = auditLensView(rec, await loadStitchAudit(client, session.workspaceId, rec.joinedIds, () => verifier.verifyStored({ workspaceId: session.workspaceId })), stitch);
        }
      }
    } catch (e) {
      logFailure("/people/[id] stitch", e);
    }
  }

  const error = unstitchErrorMessage(one(sp.error)) ?? gateTestErrorMessage(one(sp.error)) ?? cardReviewErrorMessage(one(sp.error));
  const notice = error ? null : (unstitchedNotice(one(sp.unstitched)) ?? gateTestNotice(one(sp.gate)) ?? (one(sp.card) === "confirmed" ? CARD_CONFIRMED : null));

  return (
    <main className="app-page person-page">
      {stitch && rec ? (
        <header className="person-head">
          <p className="person-back">
            <a href="/pipeline">Back to pipeline</a>
          </p>
          <p className="person-tags">
            <span className={`pill ${stitch.basis.tone}`}>{stitch.basis.label}</span>
            {stitch.simulated ? <Simulated /> : null}
            {card ? <StatusBadge kind={card.consentBadge} /> : null}
          </p>
          <h1>{stitch.title}</h1>
          <p className="person-summary">{stitch.summary}</p>
          <div className="person-tools">
            <nav className="ap-seg lens-switch" aria-label="Lens">
              {lensLinks(stitch.personId, lens).map((l) => (
                <a key={l.lens} className="ap-seg-btn" href={l.href} aria-current={l.current ? "true" : undefined}>
                  {l.label}
                </a>
              ))}
            </nav>
            {stitch.gateTest ? (
              <form method="post" action="/api/demo/gate-test" className="gate-test">
                <input type="hidden" name="personId" value={stitch.personId} />
                <button type="submit" name="action" value={stitch.gateTest.action} className="btn line sm">
                  {stitch.gateTest.label}
                </button>
              </form>
            ) : null}
          </div>
        </header>
      ) : (
        <h1>{card ? card.name : "Person"}</h1>
      )}

      {error ? (
        <p className="card pad tint-coral person-notice" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className={notice.startsWith("Gate blocked") ? "card pad tint-coral person-notice" : "card pad tint-leaf person-notice"} role="status">
          {notice}
        </p>
      ) : null}
      <NoticeToast message={notice} />
      {view.state === "error" ? (
        <p className="app-error" role="alert">
          Something went wrong on our side, and nothing was changed.
        </p>
      ) : null}
      {view.state === "ready" && !stitch ? (
        <p className="app-error" role="alert">
          The evidence view could not be loaded right now. The Timeline below is complete.
        </p>
      ) : null}

      {stitch && rec ? <StitchBoard view={stitch} lens={lens} audit={audit} xray={xrayOf(rec)} /> : null}

      <section className="person-timeline" aria-labelledby="timeline-h">
        <h2 id="timeline-h">Timeline</h2>
        <p className="app-lede">{view.sentence}</p>
        {card ? (
          <div className="person-facts">
            {card.organisation ? <p>{card.organisation}</p> : null}
            <p>Stage: {card.stageLabel}</p>
            <p>
              Next: {card.nextAction.label}. {card.nextAction.reason} {card.nextAction.simulated ? <Simulated /> : null}
            </p>
            {stitch ? null : (
              <p className="app-status">
                <StatusBadge kind={card.consentBadge} />
              </p>
            )}
          </div>
        ) : null}
        <ol className="app-list seam-rail seam">
          {view.timeline.map((t) => (
            <li key={t.id} className="app-card">
              <h2>
                {t.date}: {t.title}
              </h2>
              <p>{t.summary}</p>
              {t.evidence ? (
                <details>
                  <summary>Evidence</summary>
                  <p>{t.evidence.source}</p>
                  {t.evidence.quote ? <blockquote>{t.evidence.quote}</blockquote> : null}
                </details>
              ) : null}
            </li>
          ))}
        </ol>
      </section>
      {view.action ? (
        <a className="app-button" href={view.action.href}>
          {view.action.label}
        </a>
      ) : null}
    </main>
  );
}
