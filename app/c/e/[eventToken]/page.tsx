// /c/e/[eventToken] (task 15.2; CR-01 task 44.1, AC-R38.1, AC-R38.2): the public Visitor_Form opened from the Booth_QR.
// No sign-in. The token is resolved through resolve_public_token; every box starts unticked (AC-R36.2). The page is plain HTML
// that posts to /api/c/e/[eventToken]; the proof-of-work script runs under the per-request CSP nonce.
// At a college fair the page first asks "Are you 18 or older?" as its own step (a GET form, so it needs no script). A yes shows
// the usual form; a no shows the guardian form, which takes only the student's name and their guardian's phone or email.
import { headers } from "next/headers";
import { publicDeps } from "../../../../src/web-data.ts";
import { AGE_ANSWERS, AGE_QUESTION, FIELD_MAX, formErrorText, GUARDIAN_FIELD_MAX, visitorFormView } from "../../../../src/views/public-consent.ts";
import { POW_SCRIPT } from "../../../../src/platform/security/pow.ts";
import { Field } from "../../../../components/shell.tsx";

export const dynamic = "force-dynamic";

export default async function VisitorFormPage({ params, searchParams }: { params: Promise<{ eventToken: string }>; searchParams?: Promise<{ error?: string; age?: string }> }) {
  const { eventToken } = await params;
  const q = (await searchParams) ?? {};
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  let view;
  try {
    view = await visitorFormView((await publicDeps()).visitor, eventToken, { age: q.age });
  } catch {
    return (
      <main className="app-page public-page">
        <h1>Sign-up is not available</h1>
        <p role="alert" className="app-error">This page could not be loaded right now. Try again in a moment.</p>
      </main>
    );
  }
  if (view.state === "invalid") {
    return (
      <main className="app-page public-page">
        <h1>This link is not valid</h1>
        <p role="alert" className="app-error">{view.message}</p>
      </main>
    );
  }
  const here = `/c/e/${encodeURIComponent(eventToken)}`;
  const error = formErrorText(q.error);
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
      {/* POW_SCRIPT can finish before hydration and change this text; without the flag React treats that as a mismatch,
          re-renders the form and the Send button goes back to disabled. */}
      <p id="pow-status" role="status" className="app-muted" suppressHydrationWarning>Getting the form ready. This needs JavaScript.</p>
      <button id="visitor-submit" type="submit" className="app-button" disabled>Send</button>
    </>
  );
  return (
    <main className="app-page public-page">
      <h1>{view.eventName}</h1>
      <p className="app-lede">{view.businessName}</p>
      <p>{view.message}</p>
      {error ? <p role="alert" className="app-error">{error}</p> : null}
      <section className="app-card" aria-label="Consent notice">
        <h2>What happens to your details</h2>
        <p>{view.noticeText}</p>
      </section>
      {view.age === "ask" ? (
        <form method="get" action={here} className="auth-form">
          <fieldset>
            <legend>{AGE_QUESTION}</legend>
            <button type="submit" name="age" value="adult" className="app-button">{AGE_ANSWERS.adult}</button>
            <button type="submit" name="age" value="minor" className="app-button">{AGE_ANSWERS.minor}</button>
          </fieldset>
        </form>
      ) : view.age === "minor" ? (
        <form id="visitor-form" method="post" action={`/api/c/e/${encodeURIComponent(eventToken)}`} className="auth-form">
          <p className="app-muted">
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
        <form id="visitor-form" method="post" action={`/api/c/e/${encodeURIComponent(eventToken)}`} className="auth-form">
          {view.age === "adult" ? (
            <>
              <p className="app-muted">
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
      {view.age === "ask" ? null : <script nonce={nonce} dangerouslySetInnerHTML={{ __html: POW_SCRIPT }} />}
      <p className="app-muted">
        {view.grievanceContact ? `Grievance contact: ${view.grievanceContact}` : "Ask the staff for the grievance contact."}
      </p>
    </main>
  );
}
