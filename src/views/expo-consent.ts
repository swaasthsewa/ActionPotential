// The agreement answer in Expo Mode (CR-02 W1-E1; CR2-R12.1, AC-R3.7a, AC-R3.7b). Pure: no I/O, no React, no Node built-ins,
// because the phone (components/expo-capture.tsx) runs it.
// "Not asked" is no longer a silent default. Nothing is chosen for any capture (CR-02 W5-01, CR2-R12.6: an answer chosen
// for one visitor is never the next visitor's default). The answer stays optional and outside the tap limit (AC-R3.7b): the shutter and the tag still save, plus
// the age answer at a college fair, so at most three taps (AC-R3.7a). A capture saved with no answer, or with "Not asked",
// is stored as not asked, and the page then says "No follow-up will be drafted. Ask now" with the visitor QR (the event's
// booth QR) one tap away, so staff can let the visitor choose for themselves at once.

import type { Agreement } from "../modules/capture/index.ts";

export type { Agreement };

/** The answers in the order of AGREEMENTS (src/modules/capture/index.ts), with the same labels (tested). */
export const AGREEMENT_CHOICES: { value: Agreement; label: string }[] = [
  { value: "not_asked", label: "Not asked" },
  { value: "card_given", label: "They gave me their card for a follow-up" },
  { value: "staff_verbal", label: "They agreed verbally to updates" },
];

/** The words after a not-asked save (CR2-R12.1). */
export const ASK_NOW = "No follow-up will be drafted. Ask now";
export const SHOW_VISITOR_QR = "Show the visitor QR";
export const HIDE_VISITOR_QR = "Hide the visitor QR";
export const VISITOR_QR_NOTE = "The visitor scans this with their own phone and chooses what they agree to. Their answer is recorded as theirs.";
export const VISITOR_QR_LABEL = "Visitor QR code that opens the booth form for this event";
/** When the page has no booth QR to show (it could not be drawn): the event page has the printed one. */
export const NO_VISITOR_QR = "The visitor QR could not be drawn here. Open the event page for the printed booth QR.";

/** What the next capture starts with after a save (CR-02 W5-01, CR2-R12.6): every visitor is asked again, so nothing from
 * the last one carries over. A basis belongs to one person, so the agreement starts empty too and is never kept on the phone. */
export function nextCaptureState(): { agreement: Agreement | null; adult: boolean | null; guardianContact: string; note: string; tag: null } {
  return { agreement: null, adult: null, guardianContact: "", note: "", tag: null };
}

/** What is stored for a capture: no answer is "not asked"; a minor has no agreement at all (AC-R38.2). */
export function storedAgreement(chosen: Agreement | null, minor: boolean): Agreement {
  return minor || chosen === null ? "not_asked" : chosen;
}

/** The line under the answers, so the consequence is shown before the save as well as after it. */
export function agreementHint(chosen: Agreement | null): string {
  if (chosen === null) return "Nothing chosen: the card is saved as not asked, and no follow-up is drafted.";
  if (chosen === "not_asked") return "Not asked: no follow-up is drafted. You can show the visitor QR after saving.";
  if (chosen === "card_given") return "A follow-up about this conversation can be drafted for your approval.";
  return "Updates can be drafted for your approval. The staff member and the time are recorded.";
}

/** True when the save should show ASK_NOW with the visitor QR: a not-asked capture of an adult (or anyone outside a fair). */
export function asksNow(chosen: Agreement | null, minor: boolean): boolean {
  return !minor && storedAgreement(chosen, minor) === "not_asked";
}

/** The taps from the camera to "Saved" for one capture: the shutter, the tag, and the age answer at a college fair (AC-R3.7a). */
export function tapsToSaved(askAge: boolean): number {
  return askAge ? 3 : 2;
}
