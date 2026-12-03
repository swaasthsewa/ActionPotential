// /people/[id] (task 23.3; CR-01 tasks 24.1, 25.2, 25.3, 26.1, 27.1: CR1-R33, CR1-R34a, CR1-R34, CR1-R35, AC-R46.5; page spec D3).
// UNVERIFIED: Next.js is not installed here. The logic is in src/views/people.ts (the Timeline), src/views/stitch.ts (the
// Stitch_Board and the lens) and src/views/card-xray.ts (the card); the reads are loadPersonDetail and loadStitch.
// Order: the D3 header, the Stitch_Board with its lens panel (?lens=sales|audit, kept in the URL), the card X-ray when the
// person has a card, then the Timeline with its Evidence. A person who withdrew or was erased shows the status alone (AC-R12.4a).
// Notices and refusals arrive as fixed codes (?unstitched=1, ?gate=, ?card=confirmed, ?error=) mapped to fixed text here.
// A person marked as under 18 also gets the guardian card (#guardian, CR-01 task 44.1; AC-R12.9, AC-R38.3, CR1-R46.2): the
// "Minor · guardian request" badge with the request's status, the link to copy and hand over, and the form that makes one
// (?guardian=created, ?guardian_error=<code>). The App sends nothing.
// CR-02 W2-C5 (CR2-R20.4): the page is on AppPage (h1 "People: <name>") with the person's actions: Draft message (zone ZB's
// ComposerPanel, which comes back here with ?done=composed or ?error=compose_<code>), Add reminder (zone ZD's ReminderForm),
// Edit deal value (POST /api/opportunities/[id]/value, ?done=value_saved, ?error=value_<code>), and for a guardian-confirmed
// minor zone ZF's "Draft admissions update" (see the marked mount point). The guardian card shows ZF's GuardianShare to staff
// (Copy, Share on WhatsApp and the QR of the link), the item parked from Wave 1.
import "../../../styles/pages/person.css";
import "../../../styles/pages/people.css";
import "../../../components/review-screens.css";
import { logFailure } from "../../../src/web-log.ts";
import { notFound } from "next/navigation";
import { appBaseUrl, consentDeps, isDemoCopy, masterKey, workspaceClient, sessionOrRedirect } from "../../../src/web-data.ts";
import { AppPage } from "../../../components/shell/app-page.tsx";
import { ComposerPanel } from "../../../components/approvals/composer-panel.tsx";
import { composeErrorMessage, composeNoticeMessage } from "../../../src/modules/drafts/compose-form.ts";
import { GuardianShare } from "../../../components/guardian/guardian-share.tsx";
import { GuardianUpdateDraft } from "../../../components/guardian/guardian-update-draft.tsx";
import { guardianShare } from "../../../src/views/guardian-share.ts";
import { loadBusiness } from "../../../src/views/public-store.ts";
import { openDealOf } from "../../../src/modules/pipeline/pg-store.ts";
import { DEAL_VALUE_ANCHOR, DEAL_VALUE_FIELD, dealValueDoneMessage, dealValueErrorMessage, dealValueView, type DealValueView } from "../../../src/views/people-deal-value.ts";
import { personActionLinks } from "../../../src/views/people.ts";
import { loadGuardianSection } from "../../../src/views/guardian-store.ts";
import { guardianCreateErrorText, type GuardianSectionView } from "../../../src/views/guardian.ts";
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
import { ReminderForm } from "../../../components/today/reminder-form.tsx";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
const CARD_CONFIRMED = "Card confirmed: the raw photo was deleted.";
/** Set to true with zone ZF's "Draft admissions update" mount below (the request in ZC's W2 report). */
const ADMISSIONS_UPDATE_MOUNTED: boolean = true;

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
    note:
      c.reviewedAt !== null
        ? c.source === "badge_qr" ? "Confirmed by a member: the details came from the badge QR." : "Confirmed by a member: the raw photo was deleted."
        : c.source === "badge_qr" ? "Read from the badge QR: no photo was kept." : c.card === null ? "Saved without a photo to check against." : null,
    source: c.source ?? "card_photo",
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

  let guardian: GuardianSectionView | null = null;
  if (view.state === "ready") {
    try {
      guardian = await loadGuardianSection(await workspaceClient(), session.workspaceId, id, { masterKey: masterKey(), baseUrl: appBaseUrl() });
    } catch (e) {
      logFailure("/people/[id] guardian", e);
    }
  }
  const guardianError = guardianCreateErrorText(one(sp.guardian_error));
  // Staff hand the guardian link over from their own phone: Copy, Share on WhatsApp (no number: they choose the chat) and its QR.
  let share = null;
  if (guardian?.link) {
    try {
      share = guardianShare(guardian.link, (await loadBusiness(await workspaceClient(), session.workspaceId))?.name ?? null);
    } catch (e) {
      logFailure("/people/[id] guardian share", e);
    }
  }

  // Edit deal value (CR2-R20.4): the person's open deal, if any.
  let dealValue: DealValueView | null = null;
  if (view.state === "ready" && card) {
    try {
      dealValue = dealValueView(id.toLowerCase(), await openDealOf(await workspaceClient(), session.workspaceId, id));
    } catch (e) {
      logFailure("/people/[id] deal value", e);
    }
  }
  const actions = view.state === "ready" && card ? personActionLinks({ deal: dealValue?.form != null, admissions: ADMISSIONS_UPDATE_MOUNTED && guardian?.status === "confirmed" }) : [];

  const error =
    unstitchErrorMessage(one(sp.error)) ??
    gateTestErrorMessage(one(sp.error)) ??
    cardReviewErrorMessage(one(sp.error)) ??
    dealValueErrorMessage(one(sp.error)) ??
    (one(sp.error)?.startsWith("compose_") ? composeErrorMessage(one(sp.error)) : null);
  const notice = error
    ? null
    : (unstitchedNotice(one(sp.unstitched)) ??
      gateTestNotice(one(sp.gate)) ??
      (one(sp.card) === "confirmed" ? CARD_CONFIRMED : null) ??
      dealValueDoneMessage(one(sp.done)) ??
      composeNoticeMessage(one(sp.done)));
  const title = stitch ? stitch.title : card ? card.name : "Person";

  return (
    <AppPage
      kicker="People"
      title={title}
      lede={stitch ? <span className="person-summary">{stitch.summary}</span> : null}
      className="person-page"
      actions={
        <a className="btn line sm person-back-link" href="/pipeline">
          Back to pipeline
        </a>
      }
    >
      {stitch && rec ? (
        <div className="person-head">
          <p className="person-tags">
            <span className={`pill ${stitch.basis.tone}`}>{stitch.basis.label}</span>
            {stitch.simulated ? <Simulated /> : null}
            {guardian ? <StatusBadge kind="minor_guardian" detail={guardian.badgeDetail} /> : card ? <StatusBadge kind={card.consentBadge} /> : null}
          </p>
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
        </div>
      ) : null}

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

      {actions.length > 0 ? (
        <nav className="person-actions" aria-label="Actions for this person">
          {actions.map((a) => (
            <a key={a.href} className="btn line sm" href={a.href}>
              {a.label}
            </a>
          ))}
        </nav>
      ) : null}

      {guardian ? (
        <section id="guardian" className="card pad person-guardian" aria-labelledby="guardian-h">
          <h2 id="guardian-h">Guardian consent</h2>
          <p>
            <StatusBadge kind="minor_guardian" detail={guardian.badgeDetail} />
          </p>
          <p>{guardian.line}</p>
          {one(sp.guardian) === "created" ? <p role="status">Guardian link made. Copy it and hand it over from your own app.</p> : null}
          {guardianError ? (
            <p role="alert" className="app-error">
              {guardianError}
            </p>
          ) : null}
          {guardian.link ? (
            <>
              <p>
                <code>{guardian.link}</code>
              </p>
              <GuardianShare link={guardian.link} share={share} />
            </>
          ) : null}
          {guardian.contact ? <p className="small muted">Guardian&apos;s contact, given by the student: {guardian.contact}</p> : null}
          {guardian.form ? (
            <form method="post" action={guardian.form.action} className="auth-form">
              <div className="field">
                <label htmlFor="guardian-contact">{guardian.form.field}</label>
                <input id="guardian-contact" name="guardian_contact" required maxLength={254} autoComplete="off" />
              </div>
              <button type="submit" className="btn line sm">
                {guardian.form.label}
              </button>
            </form>
          ) : null}
        </section>
      ) : null}

      {/* CR-02 W2-C5 (CR2-R20.4) and W2-F3 (CR2-R25.1): zone ZF's "Draft admissions update", for a guardian-confirmed minor
          only; the action link above lands on #admissions-update. */}
      {view.state === "ready" && guardian?.status === "confirmed" ? (
        <section id="admissions-update" aria-label="Draft admissions update">
          <GuardianUpdateDraft view={guardian.update} notice={one(sp.guardian_update)} />
        </section>
      ) : null}

      {stitch && rec ? <StitchBoard view={stitch} lens={lens} audit={audit} xray={xrayOf(rec)} /> : null}

      {view.state === "ready" && card ? (
        <div className="person-work">
          {/* CR-02 W2-C5 (zone ZB's composer): Draft message. Save comes back here with ?done=composed or ?error=compose_<code>. */}
          <ComposerPanel workspaceId={session.workspaceId} personId={id.toLowerCase()} back={`/people/${id.toLowerCase()}`} />
          {/* CR-02 W2-D2 (zone ZD's form): Add reminder, for an active person only. */}
          <ReminderForm personId={id} workspaceId={session.workspaceId} personName={card.name} query={sp} />
          {dealValue ? (
            <section id={DEAL_VALUE_ANCHOR} className="card pad person-deal-value" aria-labelledby={`${DEAL_VALUE_ANCHOR}-h`}>
              <h2 id={`${DEAL_VALUE_ANCHOR}-h`}>{dealValue.heading}</h2>
              <p>{dealValue.current}</p>
              {dealValue.form ? (
                <form method="post" action={dealValue.form.action} className="person-deal-form">
                  <input type="hidden" name="back" value={dealValue.form.back} />
                  <div className="field">
                    <label htmlFor={`${DEAL_VALUE_ANCHOR}-input`}>{dealValue.form.label}</label>
                    <input
                      id={`${DEAL_VALUE_ANCHOR}-input`}
                      name={DEAL_VALUE_FIELD}
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={dealValue.form.maxLength}
                      defaultValue={dealValue.form.value}
                      aria-describedby={`${DEAL_VALUE_ANCHOR}-hint`}
                    />
                    <p id={`${DEAL_VALUE_ANCHOR}-hint`} className="small muted">
                      {dealValue.form.hint}
                    </p>
                  </div>
                  <button type="submit" className="btn primary sm">
                    {dealValue.form.submit}
                  </button>
                </form>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}

      <section className="person-timeline" aria-labelledby="timeline-h">
        <h2 id="timeline-h">Timeline</h2>
        <p className="person-timeline-lede">{view.sentence}</p>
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
    </AppPage>
  );
}
