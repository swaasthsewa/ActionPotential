// Capture review list and Event summary for /events/[id] (task 21.5, AC-R3.9, AC-R2.5). Pure.
// The summary counts people by tag and names the consent gaps in plain words, for example "3 people agreed only to a
// follow-up; ask before adding them to updates".
// Capture modes (CR-01 tasks 50.2 and 50.3): a badge capture says its details came from the badge QR, a voice note's text is
// the note (labelled Simulated when the speech Simulator made it), and a voice note that is waiting or did not work says so.
// CR-02 W1-E1 (CR2-R12.1): the summary counts the not-asked captures (an under-18 visitor is not one: a guardian is asked
// instead) and offers "Ask via QR", which goes to the event's visitor QR on the same page. W1-E5 (CR2-R12.5): a capture kept
// for review because no name could be read says so and links to its review. W2-E6 (CR2-R22.2): a card from a card batch says so.
import { AGREEMENT_LABELS, type Agreement, type CaptureSource } from "../modules/capture/index.ts";
import { VOICE_WORDS, type VoiceStatus } from "../modules/capture/voice-note.ts";

export interface CaptureInput {
  id: string;
  tag: string;
  agreement: Agreement;
  note: string | null;
  status: string;
  fields: Record<string, unknown>;
  simulated: boolean;
  capturedAt: string;
  personId: string | null;
  /** Absent reads as a card photo (rows written before migration 0033). */
  source?: CaptureSource;
  noteSimulated?: boolean;
  voiceStatus?: VoiceStatus | null;
  /** The card batch the capture came from (CR-02 W2-E6, migration 0044); absent or null for an Expo Mode capture. */
  batchId?: string | null;
}

/** The id of the visitor QR on /events/[id] (the standee QR), which "Ask via QR" goes to. */
export const VISITOR_QR_ANCHOR = "visitor-qr";
export const ASK_VIA_QR = "Ask via QR";

/** fields.review on a capture kept for review (src/modules/capture/index.ts, CR2-R12.5). */
export const NEEDS_NAME_TITLE = "No name could be read: review this card";

/** The line a card of a card batch shows (CR2-R22.2). */
export const FROM_CARD_BATCH = "From a card batch";

/** The line a badge capture shows, here and on the card review (AC-R3.6). */
export const FROM_BADGE_QR = "From the badge QR";

export interface CaptureRowView {
  id: string;
  title: string;
  tagLabel: string;
  agreementLabel: string;
  statusWord: string;
  lines: string[];
  note: string | null;
  /** The note came from the speech Simulator. */
  noteSimulated: boolean;
  /** What became of a voice note that is not (yet) the note, in words; null when there is none or it worked. */
  voiceLine: string | null;
  simulated: boolean;
  personHref: string | null;
  when: string;
  /** Kept for review because no name could be read (CR2-R12.5). */
  needsName: boolean;
}

export interface NotAskedView {
  count: number;
  sentence: string;
  action: { label: string; href: string };
}

export interface EventCapturesView {
  sentence: string;
  byTag: { label: string; count: number }[];
  gaps: string[];
  rows: CaptureRowView[];
  /** The not-asked captures and the "Ask via QR" action, or null when there are none (CR2-R12.1). */
  notAsked: NotAskedView | null;
}

const TAG_LABELS: Record<string, string> = { hot: "Hot", warm: "Warm", cold: "Cold" };
const STATUS_WORDS: Record<string, string> = {
  synced: "Waiting to be read",
  done: "Read",
  unreadable: "Could not be read: take the photo again",
  not_a_card: "Not a business card",
  failed: "Could not be read",
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, 300) : null);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function eventCapturesView(captures: CaptureInput[]): EventCapturesView {
  const rows: CaptureRowView[] = captures.map((c) => {
    const f = c.fields;
    const name = str(f.name);
    const needsName = f.review === "no_name";
    return {
      id: c.id,
      title: needsName ? NEEDS_NAME_TITLE : name ?? (c.status === "synced" ? (c.source === "badge_qr" ? "Badge waiting to be read" : "Card waiting to be read") : "No name read"),
      tagLabel: TAG_LABELS[c.tag] ?? "Untagged",
      agreementLabel: AGREEMENT_LABELS[c.agreement] ?? "Unknown",
      statusWord: needsName ? "Needs review" : STATUS_WORDS[c.status] ?? "Status unknown",
      // fields.guardian: a college fair minor's line, which points staff to the guardian link on the person page (CR1-R46.1).
      lines: [c.source === "badge_qr" ? FROM_BADGE_QR : c.batchId ? FROM_CARD_BATCH : null, str(f.title), str(f.organisation), str(f.email), str(f.phone), str(f.reason), str(f.followUp), str(f.guardian)].filter((x): x is string => x !== null),
      note: c.note,
      noteSimulated: c.note !== null && c.noteSimulated === true,
      voiceLine: c.voiceStatus && c.voiceStatus !== "done" ? VOICE_WORDS[c.voiceStatus] : null,
      simulated: c.simulated,
      personHref: c.personId ? `/people/${c.personId}` : null,
      when: c.capturedAt.slice(0, 16).replace("T", " "),
      needsName,
    };
  });
  const count = (tag: string) => captures.filter((c) => c.tag === tag).length;
  const followUpOnly = captures.filter((c) => c.agreement === "card_given").length;
  // An under-18 visitor is stored as not asked with no basis on purpose: the guardian is asked instead, so they are not counted.
  const notAsked = captures.filter((c) => c.agreement === "not_asked" && c.fields.minor !== true).length;
  const waiting = captures.filter((c) => c.status === "synced").length;
  const gaps: string[] = [];
  if (followUpOnly > 0) gaps.push(`${plural(followUpOnly, "person", "people")} agreed only to a follow-up; ask before adding them to updates.`);
  // The not-asked gap has its own line with the "Ask via QR" action (notAsked below).
  const sentence =
    captures.length === 0
      ? "No cards captured yet. Open Expo Mode at your booth to start."
      : `${plural(captures.length, "card", "cards")} captured: ${count("hot")} hot, ${count("warm")} warm, ${count("cold")} cold.${waiting > 0 ? ` ${waiting} still being read.` : ""}`;
  const notAskedView: NotAskedView | null =
    notAsked === 0
      ? null
      : {
          count: notAsked,
          sentence: `${plural(notAsked, "card was", "cards were")} saved as not asked, so no follow-up will be drafted for ${notAsked === 1 ? "that visitor" : "those visitors"}. Show the visitor QR so they can choose for themselves.`,
          action: { label: ASK_VIA_QR, href: `#${VISITOR_QR_ANCHOR}` },
        };
  return { sentence, byTag: ["hot", "warm", "cold"].map((t) => ({ label: TAG_LABELS[t], count: count(t) })), gaps, rows, notAsked: notAskedView };
}
