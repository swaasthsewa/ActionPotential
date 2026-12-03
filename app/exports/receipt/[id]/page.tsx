// /exports/receipt/[id] (CR-02 W2-H4; CR2-R28.2; D2): a consent receipt on one print-styled sheet: what was agreed, how and
// when, its payload digest and Ed25519 signature with the signature checked against the workspace's own key bundle
// (verificationKeyBundle), its salted field hashes (never the values), its ledger events with their hash links, and a verify QR
// that opens the signed-in /verify page (nothing is public; the sheet says so). The browser prints it, or saves it as a PDF; no
// PDF library. Owner only. UNVERIFIED under Next.js; the logic is in src/views/export-print.ts.
import "../../../../styles/pages/campaigns.css";
import { notFound } from "next/navigation";
import { logFailure } from "../../../../src/web-log.ts";
import { appBaseUrl, sessionOrRedirect, workspaceClient } from "../../../../src/web-data.ts";
import { verificationKeyBundle, type VerificationKeyBundle } from "../../../../src/modules/consent/ledger/contracts.ts";
import { readReceiptPacket } from "../../../../src/views/export-store.ts";
import { PRINT_HINT, receiptPrintView } from "../../../../src/views/export-print.ts";
import { sessionContext } from "../../../../src/views/verify.ts";
import { campaignOwnerOnly } from "../../../../src/views/campaigns.ts";
import { boothQr } from "../../../../src/views/booth-qr.ts";
import { OwnerOnly } from "../../../../components/owner-only.tsx";
import { AppPage } from "../../../../components/shell/app-page.tsx";
import { BoothQrImage } from "../../../../components/booth-qr-image.tsx";
import { PrintButton } from "../../../../components/campaigns/print-button.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Consent receipt · ActionPotential" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ReceiptPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await sessionOrRedirect();
  const refused = campaignOwnerOnly(session.role);
  if (refused) return <OwnerOnly title="Print a receipt" view={refused} />;
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const packet = await readReceiptPacket(await workspaceClient(), session.workspaceId, id.toLowerCase());
  if (!packet) notFound();
  let bundle: VerificationKeyBundle | null = null;
  try {
    // The session's own workspace only (D2): no id from the request reaches the bundle.
    bundle = await verificationKeyBundle(sessionContext(session));
  } catch (e) {
    logFailure("/exports/receipt/[id] key bundle", e);
  }
  const view = receiptPrintView(packet.receipt, packet.events, packet.person, packet.business, bundle, appBaseUrl());
  const qr = boothQr(view.verifyUrl);
  return (
    <AppPage kicker="Print a receipt" title={view.title} lede={PRINT_HINT} className="export-page" actions={<PrintButton />}>
      <article className="card pad export-sheet" aria-labelledby="receipt-sheet-h">
        <header>
          <p className="kicker">{view.business}</p>
          <h2 id="receipt-sheet-h">{view.title}</h2>
          <p>{view.person}</p>
        </header>
        <section aria-labelledby="receipt-facts-h">
          <h3 id="receipt-facts-h">What was agreed</h3>
          <dl className="export-facts">
            {view.facts.map((f) => (
              <div key={f.label} className="contents">
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section aria-labelledby="receipt-sig-h">
          <h3 id="receipt-sig-h">Signature</h3>
          <p className="export-signature">
            <span aria-hidden="true">{view.signature.state === "valid" ? "✓ " : view.signature.state === "invalid" ? "✕ " : "• "}</span>
            {view.signature.label}
          </p>
          <p className="small">{view.signature.detail}</p>
          <dl className="export-facts">
            {view.hashes.map((h) => (
              <div key={h.label} className="contents">
                <dt>{h.label}</dt>
                <dd className="export-hash">{h.value}</dd>
              </div>
            ))}
          </dl>
        </section>
        {view.fieldHashes.length > 0 ? (
          <section aria-labelledby="receipt-fields-h">
            <h3 id="receipt-fields-h">Salted hashes of the personal details</h3>
            <p className="small muted">The details themselves are not printed. Each hash only matches the detail it was made from.</p>
            <dl className="export-facts">
              {view.fieldHashes.map((h) => (
                <div key={h.label} className="contents">
                  <dt>{h.label}</dt>
                  <dd className="export-hash">{h.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}
        <section aria-labelledby="receipt-events-h">
          <h3 id="receipt-events-h">Ledger events</h3>
          <div className="campaign-table-wrap" role="region" aria-labelledby="receipt-events-h" tabIndex={0}>
            <table className="campaign-table">
              <thead>
                <tr>
                  <th scope="col">Line</th>
                  <th scope="col">What</th>
                  <th scope="col">When</th>
                  <th scope="col">Hash</th>
                  <th scope="col">Previous hash</th>
                </tr>
              </thead>
              <tbody>
                {view.events.map((e) => (
                  <tr key={e.seq}>
                    <th scope="row">{e.seq}</th>
                    <td>{e.what}</td>
                    <td>{e.when}</td>
                    <td className="export-hash">{e.hash}</td>
                    <td className="export-hash">{e.prevHash}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section aria-labelledby="receipt-verify-h" className="export-verify">
          {qr ? <BoothQrImage size={qr.size} path={qr.path} label="QR code of the Verify page, for someone signed in to this workspace" className="export-qr-img" /> : null}
          <div>
            <h3 id="receipt-verify-h">Verify</h3>
            <p className="export-hash">{view.verifyUrl}</p>
            <p className="small">{view.verifyNote}</p>
          </div>
        </section>
      </article>
    </AppPage>
  );
}
