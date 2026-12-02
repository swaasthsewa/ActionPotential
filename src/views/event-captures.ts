// Capture review list and Event summary for /events/[id] (task 21.5, AC-R3.9, AC-R2.5). Pure.
// The summary counts people by tag and names the consent gaps in plain words, for example "3 people agreed only to a
// follow-up; ask before adding them to updates".
// Capture modes (CR-01 tasks 50.2 and 50.3): a badge capture says its details came from the badge QR, a voice note's text is
// the note (labelled Simulated when the speech Simulator made it), and a voice note that is waiting or did not work says so.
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
}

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
}

export interface EventCapturesView {
  sentence: string;
  byTag: { label: string; count: number }[];
  gaps: string[];
  rows: CaptureRowView[];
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
    return {
      id: c.id,
      title: name ?? (c.status === "synced" ? (c.source === "badge_qr" ? "Badge waiting to be read" : "Card waiting to be read") : "No name read"),
      tagLabel: TAG_LABELS[c.tag] ?? "Untagged",
      agreementLabel: AGREEMENT_LABELS[c.agreement] ?? "Unknown",
      statusWord: STATUS_WORDS[c.status] ?? "Status unknown",
      // fields.guardian: a college fair minor's line, which points staff to the guardian link on the person page (CR1-R46.1).
      lines: [c.source === "badge_qr" ? FROM_BADGE_QR : null, str(f.title), str(f.organisation), str(f.email), str(f.phone), str(f.reason), str(f.followUp), str(f.guardian)].filter((x): x is string => x !== null),
      note: c.note,
      noteSimulated: c.note !== null && c.noteSimulated === true,
      voiceLine: c.voiceStatus && c.voiceStatus !== "done" ? VOICE_WORDS[c.voiceStatus] : null,
      simulated: c.simulated,
      personHref: c.personId ? `/people/${c.personId}` : null,
      when: c.capturedAt.slice(0, 16).replace("T", " "),
    };
  });
  const count = (tag: string) => captures.filter((c) => c.tag === tag).length;
  const followUpOnly = captures.filter((c) => c.agreement === "card_given").length;
  const notAsked = captures.filter((c) => c.agreement === "not_asked").length;
  const waiting = captures.filter((c) => c.status === "synced").length;
  const gaps: string[] = [];
  if (followUpOnly > 0) gaps.push(`${plural(followUpOnly, "person", "people")} agreed only to a follow-up; ask before adding them to updates.`);
  if (notAsked > 0) gaps.push(`${plural(notAsked, "person was", "people were")} not asked, so there is no basis to contact ${notAsked === 1 ? "them" : "them"} yet.`);
  const sentence =
    captures.length === 0
      ? "No cards captured yet. Open Expo Mode at your booth to start."
      : `${plural(captures.length, "card", "cards")} captured: ${count("hot")} hot, ${count("warm")} warm, ${count("cold")} cold.${waiting > 0 ? ` ${waiting} still being read.` : ""}`;
  return { sentence, byTag: ["hot", "warm", "cold"].map((t) => ({ label: TAG_LABELS[t], count: count(t) })), gaps, rows };
}
