// /trust (CR-01 tasks 31.2, 32.1 and 34.1; CR1-R39.1 to CR1-R39.5, CR1-R40.2, CR1-R41.1, CR1-P5, original task 44, AC-R12.11, page
// spec D5). Public, signed-out page. UNVERIFIED: Next.js is not installed here.
// Everything on it comes from the sample ledger, built in memory with the published sample key (src/views/sample-ledger.ts), so the
// page opens no database and works with Postgres stopped. The Tamper_Lab posts to /api/trust/verify, which also reads no store.
import "../../styles/pages/trust.css";
import { logFailure } from "../../src/web-log.ts";
import { sampleLedger } from "../../src/views/sample-ledger.ts";
import { passportView } from "../../src/views/passport.ts";
import { fingerprint } from "../../src/views/consent.ts";
import { SAMPLE_KEY_ID, samplePublicKeys } from "../../src/modules/consent/sample-key.ts";
import { systemNow } from "../../src/platform/clock/index.ts";
import { TamperLab } from "../../components/trust/tamper-lab.tsx";
import { VerifyUpload } from "../../components/trust/verify-upload.tsx";
import { Passport } from "../../components/trust/passport.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trust · ActionPotential" };

const INTRO =
  "Verify the sample chain, or change this copy of it to see exactly where verification fails. Every event is hashed onto the one before it, every receipt is signed, and a signed checkpoint fixes the head.";
const NOTE =
  "The sample ledger is built in memory for this page and signed with a published sample key. In a workspace the stored ledger is append-only and protected by a trigger; changes here touch only this copy.";

export default async function TrustPage() {
  let sample;
  try {
    sample = await sampleLedger();
  } catch (e) {
    logFailure("/trust", e);
    return (
      <main className="ap-wrap trust-page">
        <h1>Hash-chain tamper lab</h1>
        <p role="alert" className="app-error">
          The sample ledger could not be built right now. Nothing was stored. Try again in a moment.
        </p>
      </main>
    );
  }
  const pem = samplePublicKeys()[SAMPLE_KEY_ID] ?? "";
  const passport = passportView(sample.passport, {}, systemNow(), { demo: false, purposeLabels: sample.labels });
  return (
    <main className="ap-wrap trust-page">
      <TamperLab copy={sample.copy} initial={sample.initial} labels={sample.labels} endpoint="/api/trust/verify" headingLevel={1} intro={INTRO} note={NOTE} idPrefix="trust-lab" />

      <section className="trust-section" aria-labelledby="trust-passport-h">
        <div className="trust-section-head">
          <p className="kicker">Passport wallet receipt</p>
          <h2 id="trust-passport-h">What a visitor sees on their receipt link</h2>
          <p className="muted">
            A synthetic person from the sample ledger. They agreed to follow-ups by email and withdrew event updates, which is seq 4 in the chain above.{" "}
            <span className="sim-tag">Sample data</span>
          </p>
        </div>
        <Passport view={passport} actions={null} sample />
      </section>

      <section id="verify" className="card pad-lg trust-section trust-verify" aria-labelledby="trust-verify-h">
        <p className="kicker">Public verifier</p>
        <h2 id="trust-verify-h">Upload a ledger export to check it</h2>
        <p>
          This check recomputes every hash link, signature and checkpoint in the file against the published sample key only. A file from a real workspace is reported as not signed with the
          sample key; its owner checks it against the workspace key on the consent page. The file is not stored, and only its hashes and the result are shown.
        </p>
        <VerifyUpload />
        <details className="trust-key">
          <summary>The published sample key</summary>
          <p className="small">
            Key id <code>{SAMPLE_KEY_ID}</code>. Fingerprint <code className="consent-wrap">{pem ? fingerprint(pem) : "unavailable"}</code>
          </p>
          <pre className="consent-key" aria-label="Sample public key in PEM format" tabIndex={0}>
            {pem}
          </pre>
        </details>
      </section>
    </main>
  );
}
