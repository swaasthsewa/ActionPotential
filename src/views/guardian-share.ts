// Guardian link share (CR2-R13.2, W1-F2): on the student's page after the college fair form (/c/g/[token]?new=1), a WhatsApp
// share button and a QR of the link sit beside "Copy guardian link". The share button is a plain `wa.me/?text=` link with no
// phone number, so the student's own WhatsApp opens with the message ready and the student picks who gets it. The App sends
// nothing. The QR is drawn by the Booth_QR encoder (src/views/booth-qr.ts) as an SVG path, so no style attribute is needed.
import { boothQr } from "./booth-qr.ts";
import { isGuardianLink } from "./guardian-link.ts";

export const WHATSAPP_SHARE_LABEL = "Share on WhatsApp";
export const SHARE_NOTE = "WhatsApp opens with the message ready. You choose who gets it and send it yourself.";
export const QR_HEADING = "Or let them scan this code";
export const QR_LABEL = "QR code of the guardian link. Your parent or guardian can scan it with their phone camera.";

/** The prefilled message: plain words, the business that asks, and the link. */
export function guardianShareText(link: string, businessName: string | null): string {
  const who = businessName && businessName.trim() !== "" ? businessName.trim() : "A business I met";
  return `${who} needs a parent or guardian to agree before they follow up with me about admissions, because I am under 18. Please open this link, read what it asks and decide: ${link}`;
}

/** `https://wa.me/?text=…`: WhatsApp's share link without a number, so the sender chooses the chat. */
export function whatsappShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export interface GuardianShare {
  text: string;
  whatsappUrl: string;
  /** The link as a QR (viewBox side and the dark modules' path), or null when it cannot be encoded. */
  qr: { size: number; path: string } | null;
}

/** The share button and QR for a guardian link, or null for anything that is not one (nothing else is ever shared). */
export function guardianShare(link: string | null, businessName: string | null): GuardianShare | null {
  if (!link || !isGuardianLink(link)) return null;
  const text = guardianShareText(link, businessName);
  const qr = boothQr(link);
  return { text, whatsappUrl: whatsappShareUrl(text), qr: qr ? { size: qr.size, path: qr.path } : null };
}
