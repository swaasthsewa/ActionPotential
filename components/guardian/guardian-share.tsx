// The guardian link's hand-over row (CR2-R13.2, W1-F2): "Copy guardian link", "Share on WhatsApp" (a wa.me/?text= link with
// no number, so the student's own WhatsApp opens and the student picks the chat) and a QR of the link. The App sends nothing.
// Text, URL and QR come from src/views/guardian-share.ts. The QR uses the Booth_QR image (attributes and classes only, CSP).
// rel="noreferrer" keeps the page address, which holds the token, out of the request to wa.me.
import { BoothQrImage } from "../booth-qr-image.tsx";
import { CopyGuardianLink } from "./copy-guardian-link.tsx";
import { QR_HEADING, QR_LABEL, SHARE_NOTE, WHATSAPP_SHARE_LABEL, type GuardianShare as Share } from "../../src/views/guardian-share.ts";

export function GuardianShare({ link, share }: { link: string; share: Share | null }) {
  return (
    <div className="guardian-share">
      <div className="guardian-share-actions">
        <CopyGuardianLink link={link} />
        {share ? (
          <a className="btn line sm" href={share.whatsappUrl} target="_blank" rel="noopener noreferrer">
            {WHATSAPP_SHARE_LABEL}
          </a>
        ) : null}
      </div>
      {share ? <p className="app-muted">{SHARE_NOTE}</p> : null}
      {share?.qr ? (
        <figure className="guardian-share-qr">
          <BoothQrImage className="guardian-qr" size={share.qr.size} path={share.qr.path} label={QR_LABEL} />
          <figcaption>{QR_HEADING}</figcaption>
        </figure>
      ) : null}
    </div>
  );
}
