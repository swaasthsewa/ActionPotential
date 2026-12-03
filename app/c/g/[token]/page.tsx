// /c/g/[token] (CR-01 task 44.1, original task 42.2; AC-R12.9, AC-R38.3, AC-R38.4, AC-R38.5, AC-R38.9, PRD 10.3): the guardian
// page of a Guardian_Request. No sign-in: the token is the only credential, resolved through resolve_public_token (kind
// guardian). It says in plain words what the student did and what the guardian is asked to confirm (admissions follow-ups
// only). The form posts to /api/c/g/[token]. With ?new=1 (the student, straight after the college fair form) it shows the link to
// forward instead, with Copy, "Share on WhatsApp" and a QR of the link (CR2-R13.2). The query carries fixed codes and a receipt
// token only. Logic: src/views/guardian.ts and src/views/guardian-share.ts.
// CR-02 W2-F3 (CR2-R25.1): the confirmation also makes an admissions update draft to the guardian's own contact, waiting on
// the business's Approval desk; the confirmed page says so. Nothing is sent.
// CR-02 W2-F5 (CR2-R32.2): the V1 public style of /trust (components/public.css), readable at 320 px.
import type { ReactNode } from "react";
import { publicDeps } from "../../../../src/web-data.ts";
import { logFailure } from "../../../../src/web-log.ts";
import { guardianFormErrorText, guardianPageView } from "../../../../src/views/guardian.ts";
import { GUARDIAN_NAME_MAX } from "../../../../src/modules/guardian/index.ts";
import { GuardianShare } from "../../../../components/guardian/guardian-share.tsx";

export const dynamic = "force-dynamic";

type Query = { new?: string; error?: string; receipt?: string };

/** A labelled control in the design system's .field (the label wraps the control, so no ids are needed). */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

function Head({ kicker, title }: { kicker: string; title: string }) {
  return (
    <header className="public-head">
      <p className="kicker">{kicker}</p>
      <h1>{title}</h1>
    </header>
  );
}

export default async function GuardianPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams?: Promise<Query> }) {
  const { token } = await params;
  const q = (await searchParams) ?? {};
  let view;
  try {
    view = await guardianPageView((await publicDeps()).guardian, token, { new: q.new, receipt: q.receipt });
  } catch (e) {
    logFailure("/c/g", e);
    return (
      <main className="ap-wrap public-page">
        <Head kicker="Guardian consent" title="Guardian consent" />
        <p role="alert" className="app-error">This page could not be loaded right now. Try again in a moment.</p>
      </main>
    );
  }
  if (view.state === "invalid" || view.state === "closed") {
    return (
      <main className="ap-wrap public-page">
        <Head kicker={view.businessName || "Guardian consent"} title={view.title} />
        <p role="alert" className="app-error">{view.message}</p>
        {view.grievanceContact ? <p className="muted public-foot">Grievance contact: {view.grievanceContact}</p> : null}
      </main>
    );
  }
  const error = guardianFormErrorText(q.error);
  return (
    <main className="ap-wrap public-page">
      <header className="public-head">
        <p className="kicker">{view.businessName}</p>
        <h1>{view.title}</h1>
        {view.state === "expired" ? null : (
          <p className="muted public-lede" role={view.state === "confirmed" ? "status" : undefined}>
            {view.message}
          </p>
        )}
      </header>
      {view.state === "expired" ? <p role="alert" className="app-error">{view.message}</p> : null}

      {view.state === "confirmed" && view.receipt ? (
        <section className="card pad-lg public-section" aria-labelledby="guardian-receipt-h">
          <h2 id="guardian-receipt-h">Your consent receipt</h2>
          <dl>
            <dt>What you agreed to</dt>
            <dd>{view.receipt.what}</dd>
            <dt>Who agreed</dt>
            <dd>{view.receipt.by}</dd>
            <dt>When</dt>
            <dd>{view.receipt.when}</dd>
            <dt>How we may contact you</dt>
            <dd>{view.receipt.channel}</dd>
            <dt>Receipt</dt>
            <dd>
              <code>{view.receipt.receiptId}</code>
            </dd>
            <dt>Signed digest (key {view.receipt.keyId})</dt>
            <dd>
              <code>{view.receipt.payloadDigest}</code>
            </dd>
          </dl>
          <p>A member of staff may now write to you about admissions, from their own WhatsApp or mail app. Nothing is sent by this App.</p>
          {view.receipt.receiptLink ? (
            <p>
              Keep your receipt link to see this record or withdraw at any time: <a href={view.receipt.receiptLink}>Open my receipt</a>.
            </p>
          ) : (
            <p className="muted">To withdraw, use the receipt link you saw when you agreed, or write to the grievance contact below.</p>
          )}
        </section>
      ) : null}

      {view.state === "pending" && view.forStudent && view.link ? (
        <section className="card pad-lg public-section" aria-labelledby="guardian-link-h">
          <h2 id="guardian-link-h">The link for your parent or guardian</h2>
          <p>
            <code>{view.link}</code>
          </p>
          <GuardianShare link={view.link} share={view.share} />
          <p className="small muted">{view.validUntil} We do not send this link to anyone: please send it yourself.</p>
        </section>
      ) : null}

      {view.state !== "confirmed" ? (
        <section className="card pad-lg public-section" aria-labelledby="guardian-what-h">
          <h2 id="guardian-what-h">What happened</h2>
          <ul>
            {view.studentDid.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          {view.asks.length > 0 ? (
            <>
              <h3>What you are asked to agree to</h3>
              <ul>
                {view.asks.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
              {view.contactLine ? <p>{view.contactLine}</p> : null}
              <h3>What you are not asked for</h3>
              <ul>
                {view.never.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </>
          ) : null}
          {view.state === "pending" && !view.forStudent ? <p className="small muted">{view.validUntil}</p> : null}
        </section>
      ) : null}

      {view.state === "pending" && !view.forStudent ? (
        <section className="card pad-lg public-section" aria-labelledby="guardian-form-h">
          <h2 id="guardian-form-h">Agree as their parent or guardian</h2>
          <form method="post" action={`/api/c/g/${encodeURIComponent(token)}`} className="public-form">
            {error ? <p role="alert" className="app-error">{error}</p> : null}
            <Field label="Your full name">
              <input name="guardian_name" required maxLength={GUARDIAN_NAME_MAX} autoComplete="name" />
            </Field>
            <Field label="How you are related to the student">
              <select name="relation" required defaultValue="">
                <option value="" disabled>
                  Choose one
                </option>
                {view.relations.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </Field>
            <label className="public-tick">
              <input type="checkbox" name="agree" value="yes" required />
              I am this student&apos;s parent or guardian, and I agree that {view.businessName} may follow up about admissions for them, and nothing else.
            </label>
            <div className="public-trap" aria-hidden="true">
              <label>
                Leave this empty
                <input name="website" tabIndex={-1} autoComplete="off" />
              </label>
            </div>
            <button type="submit" className="btn primary">I agree</button>
          </form>
        </section>
      ) : null}

      <p className="muted public-foot">
        {view.grievanceContact ? `Grievance contact: ${view.grievanceContact}` : "Ask the business for its grievance contact."} {view.legal}
      </p>
    </main>
  );
}
