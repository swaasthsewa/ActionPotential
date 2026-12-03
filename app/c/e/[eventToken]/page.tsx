// /c/e/[eventToken] (task 15.2; CR-01 task 44.1, AC-R38.1, AC-R38.2): the public Visitor_Form opened from the Booth_QR.
// No sign-in. The token is resolved through resolve_public_token; every box starts unticked (AC-R36.2). The page is plain HTML
// that posts to /api/c/e/[eventToken]; the proof-of-work script runs under the per-request CSP nonce.
// At a college fair the page first asks "Are you 18 or older?" as its own step (a GET form, so it needs no script). A yes shows
// the usual form; a no shows the guardian form, which takes only the student's name and their guardian's phone or email.
// CR-02 W2-F4 (CR2-R23.2, CR2-R23.3): `?capture=<token>` from the rep's handshake code links the form to that capture; the
// token is posted back as `capture` and kept through the age step. A used, expired or wrong-event token gives the plain form
// with nothing that says why, and the page shows nothing about the capture's person or anyone else.
// CR-02 W2-F5 (CR2-R32.2): the V1 public style of /trust (components/public.css), readable at 320 px.
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { publicDeps } from "../../../../src/web-data.ts";
import { AGE_ANSWERS, AGE_QUESTION, FIELD_MAX, formErrorText, GUARDIAN_FIELD_MAX, visitorFormView } from "../../../../src/views/public-consent.ts";
import { POW_SCRIPT } from "../../../../src/platform/security/pow.ts";
import { CONTACT_CARD_HINT, CONTACT_CARD_LINK, contactCardPath, loadContactCard } from "../../../../src/views/expo-contact-card.ts";
import { ownIdentifiers } from "../../../../src/ops/contracts.ts";

export const dynamic = "force-dynamic";

/** A labelled input in the design system's .field (the label wraps the control, so no ids are needed). */
function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {hint ? <span className="field-hint">{hint}</span> : null}
      {children}
    </label>
  );
}

function Refused({ title, message }: { title: string; message: string }) {
  return (
    <main className="ap-wrap public-page">
      <header className="public-head">
        <p className="kicker">Sign up</p>
        <h1>{title}</h1>
      </header>
      <p role="alert" className="app-error">{message}</p>
    </main>
  );
}

export default async function VisitorFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventToken: string }>;
  searchParams?: Promise<{ error?: string; age?: string; capture?: string }>;
}) {
  const { eventToken } = await params;
  const q = (await searchParams) ?? {};
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  let view;
  let card = false;
  try {
    const visitor = (await publicDeps()).visitor;
    view = await visitorFormView(visitor, eventToken, { age: q.age, capture: q.capture });
    // CR2-R23.1 (W2-E7): the business's contact card, when it has a business phone or email. It never stops the form.
    card = view.state === "ready" && (await loadContactCard({ ...visitor, own: ownIdentifiers }, eventToken).catch(() => null)) !== null;
  } catch {
    return <Refused title="Sign-up is not available" message="This page could not be loaded right now. Try again in a moment." />;
  }
  if (view.state === "invalid") return <Refused title="This link is not valid" message={view.message} />;
  const base = `/c/e/${encodeURIComponent(eventToken)}`;
  // The handshake token is kept only while it is valid, so "Change my answer" and the age step stay linked to the capture.
  const here = view.capture ? `${base}?capture=${encodeURIComponent(view.capture)}` : base;
  const action = `/api/c/e/${encodeURIComponent(eventToken)}`;
  const error = formErrorText(q.error);
  const captureField = view.capture ? <input type="hidden" name="capture" value={view.capture} /> : null;
  const powParts = (
    <>
      <div className="public-trap" aria-hidden="true">
        <label>
          Leave this empty
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <input type="hidden" name="pow_challenge" value={view.challenge} />
      <input type="hidden" name="pow_nonce" defaultValue="" />
      {captureField}
      {/* POW_SCRIPT can finish before hydration and change this text; without the flag React treats that as a mismatch,
          re-renders the form and the Send button goes back to disabled. */}
      <p id="pow-status" role="status" className="small muted" suppressHydrationWarning>Getting the form ready. This needs JavaScript.</p>
      <button id="visitor-submit" type="submit" className="btn primary" disabled>Send</button>
    </>
  );
  return (
    <main className="ap-wrap public-page">
      <header className="public-head">
        <p className="kicker">{view.businessName}</p>
        <h1>{view.eventName}</h1>
        <p className="muted public-lede">{view.message}</p>
      </header>
      {view.handshakeLine ? <p className="app-status public-handshake">{view.handshakeLine}</p> : null}
      {card ? (
        <p className="public-contact-card">
          <a className="btn line" href={contactCardPath(eventToken)} download>
            {CONTACT_CARD_LINK}
          </a>
          <span className="small muted">{CONTACT_CARD_HINT}</span>
        </p>
      ) : null}
      {error ? <p role="alert" className="app-error">{error}</p> : null}
      <section className="card pad-lg public-section" aria-label="Consent notice">
        <h2>What happens to your details</h2>
        <p>{view.noticeText}</p>
      </section>
      <section className="card pad-lg public-section" aria-label="Your answers">
        {view.age === "ask" ? (
          <form method="get" action={base} className="public-form">
            {view.capture ? <input type="hidden" name="capture" value={view.capture} /> : null}
            <fieldset>
              <legend>{AGE_QUESTION}</legend>
              <div className="public-choices">
                <button type="submit" name="age" value="adult" className="btn primary">{AGE_ANSWERS.adult}</button>
                <button type="submit" name="age" value="minor" className="btn line">{AGE_ANSWERS.minor}</button>
              </div>
            </fieldset>
          </form>
        ) : view.age === "minor" ? (
          <form id="visitor-form" method="post" action={action} className="public-form">
            <p className="small muted">
              {AGE_QUESTION} You answered: {AGE_ANSWERS.minor}. <a href={here}>Change my answer</a>
            </p>
            <input type="hidden" name="age" value="minor" />
            <Field label="Your name">
              <input name="name" required maxLength={FIELD_MAX} autoComplete="name" />
            </Field>
            <Field label="Your parent's or guardian's phone or email" hint="A phone number with the country code, or an email address. We show you a link to send them; we send nothing ourselves.">
              <input name="guardian_contact" required maxLength={GUARDIAN_FIELD_MAX} autoComplete="off" />
            </Field>
            {powParts}
          </form>
        ) : (
          <form id="visitor-form" method="post" action={action} className="public-form">
            {view.age === "adult" ? (
              <>
                <p className="small muted">
                  {AGE_QUESTION} You answered: {AGE_ANSWERS.adult}. <a href={here}>Change my answer</a>
                </p>
                <input type="hidden" name="age" value="adult" />
              </>
            ) : null}
            <Field label="Your name">
              <input name="name" required maxLength={FIELD_MAX} autoComplete="name" />
            </Field>
            <Field label="Phone" hint="With the country code. A phone number or an email address is needed.">
              <input name="phone" type="tel" maxLength={40} autoComplete="tel" />
            </Field>
            <Field label="Email">
              <input name="email" type="email" maxLength={254} autoComplete="email" />
            </Field>
            <Field label="Organisation or college" hint="Optional.">
              <input name="organisation" maxLength={FIELD_MAX} autoComplete="organization" />
            </Field>
            <fieldset>
              <legend>What you agree to. Tick only what you are happy with.</legend>
              {view.offers.map((o) => (
                <label key={o.id} className="public-tick">
                  <input type="checkbox" name="ticked" value={o.id} />
                  {o.label}
                </label>
              ))}
            </fieldset>
            {powParts}
          </form>
        )}
      </section>
      {view.age === "ask" ? null : <script nonce={nonce} dangerouslySetInnerHTML={{ __html: POW_SCRIPT }} />}
      <p className="muted public-foot">
        {view.grievanceContact ? `Grievance contact: ${view.grievanceContact}` : "Ask the staff for the grievance contact."} {view.legal}
      </p>
    </main>
  );
}
