// The printable person export (original task 35.2; AC-R12.7, AC-R40.8). Pure: the owner's PersonExportData in, a page model out.
// The page agent renders it as plain text blocks (no HTML is built here, so nothing in the data is ever parsed as markup).
import type { PersonExportData } from "../modules/erasure/index.ts";
import { CHANNEL_WORDS, METHOD_WORDS, PURPOSE_WORDS } from "./public-consent.ts";
import type { Channel, ConsentPurpose, Method } from "../modules/consent/types.ts";
import { dayLabel } from "./day-label.ts";

export interface ExportRow {
  label: string;
  value: string;
}

export interface ExportSection {
  id: "person" | "identities" | "receipts" | "events" | "facts" | "interactions" | "drafts" | "reminders" | "ledger";
  heading: string;
  /** Shown when the section has no rows. */
  empty: string;
  /** One group of rows per item (a receipt, a fact, ...). */
  items: ExportRow[][];
}

export interface PersonExportPage {
  title: string;
  lede: string;
  generatedAt: string;
  sections: ExportSection[];
  /** File name for the JSON download of the same data. */
  jsonFilename: string;
  legal: string;
}

const fmt = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata", hourCycle: "h23" }).format(d) + " IST";
};

/** A fact value is stored as JSON: a string shows as is, anything else as compact JSON text. */
export function valueText(v: unknown): string {
  if (typeof v === "string") return v;
  if (v === null || v === undefined) return "";
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

const STATUS_WORDS: Record<PersonExportData["person"]["status"], string> = {
  active: "Active",
  withdrawn: "Withdrew everything",
  erased: "Personal fields erased",
};
const EVENT_WORDS: Record<string, string> = { granted: "Agreed", withdrawn: "Withdrew", erased: "Erased" };

export function personExportPage(d: PersonExportData, generated: Date): PersonExportPage {
  const day = generated.toISOString().slice(0, 10);
  const receipts = d.receipts.map((r) => [
    { label: "Receipt", value: r.id },
    { label: "Purpose", value: PURPOSE_WORDS[r.purpose as ConsentPurpose] ?? r.purpose },
    { label: "Channel", value: CHANNEL_WORDS[r.channel as Channel] ?? r.channel },
    { label: "Basis", value: r.basis === "consent" ? "Consent" : "Information they gave us" },
    { label: "How", value: METHOD_WORDS[r.method as Method] ?? r.method },
    { label: "When", value: fmt(r.capturedAt) },
    { label: "Notice version", value: r.noticeVersion },
    { label: "Payload digest", value: r.payloadDigest },
    { label: "Signing key", value: r.keyId },
    { label: "Signature", value: r.signature },
  ]);
  return {
    title: `Data held about ${d.person.displayName}`,
    lede:
      d.person.status === "erased"
        ? "This person was erased. Their personal fields are gone; the signed receipts and the ledger events remain as proof, without them."
        : "Everything this workspace holds about this person, with their consent receipts and ledger events. Salts are never exported.",
    generatedAt: fmt(generated.toISOString()),
    sections: [
      {
        id: "person",
        heading: "Person",
        empty: "",
        items: [
          [
            { label: "Name", value: d.person.displayName },
            { label: "Title", value: d.person.title ?? "Not held" },
            { label: "Organisation", value: d.person.organisation ?? "Not held" },
            { label: "Status", value: STATUS_WORDS[d.person.status] },
            { label: "Flagged as a minor", value: d.person.minorFlag ? "Yes" : "No" },
            { label: "First recorded", value: fmt(d.person.createdAt) },
          ],
        ],
      },
      {
        id: "identities",
        heading: "Contact details",
        empty: "No email address or phone number is held.",
        items: d.identities.map((i) => [{ label: i.kind === "email" ? "Email" : i.kind === "phone" ? "Phone" : i.kind, value: i.value }]),
      },
      { id: "receipts", heading: "Consent receipts", empty: "No consent receipt is held.", items: receipts },
      {
        id: "events",
        heading: "Ledger events",
        empty: "No ledger event is held.",
        items: d.events.map((e) => [
          { label: "Event", value: `${e.seq}: ${EVENT_WORDS[e.kind] ?? e.kind}` },
          { label: "When", value: fmt(e.at) },
          { label: "Receipt", value: e.receiptId },
          { label: "Hash", value: e.hash },
        ]),
      },
      {
        id: "facts",
        heading: "Facts",
        empty: "No fact is held.",
        items: d.facts.map((f) => [
          { label: "Kind", value: f.kind },
          { label: "Value", value: valueText(f.value) },
          { label: "Quote", value: f.quote ?? "No quote" },
          { label: "Status", value: f.status },
        ]),
      },
      {
        id: "interactions",
        heading: "Interactions",
        empty: "No interaction is held.",
        items: d.interactions.map((i) => [
          { label: "When", value: fmt(i.occurredAt) },
          { label: "Channel", value: i.channel },
          { label: "Direction", value: i.direction },
          { label: "Summary", value: i.summary ?? "No summary" },
        ]),
      },
      {
        id: "drafts",
        heading: "Drafts",
        empty: "No draft is held.",
        items: d.drafts.map((x) => [
          { label: "When", value: fmt(x.createdAt) },
          { label: "Channel", value: x.channel },
          { label: "Status", value: x.status },
          { label: "Text", value: x.body },
        ]),
      },
      {
        id: "reminders",
        heading: "Reminders",
        empty: "No reminder is held.",
        items: d.reminders.map((r) => [
          { label: "Reminder", value: r.title },
          { label: "Note", value: r.note ?? "No note" },
          { label: "Due", value: dayLabel(r.dueOn) },
          { label: "State", value: r.state === "done" ? "Done" : r.snoozedUntil ? `Open, snoozed until ${dayLabel(r.snoozedUntil)}` : "Open" },
          { label: "Created", value: fmt(r.createdAt) },
          { label: "Done", value: r.doneAt ? fmt(r.doneAt) : "Not done" },
        ]),
      },
      {
        id: "ledger",
        heading: "Ledger state",
        empty: "",
        items: [
          [
            { label: "Ledger head", value: d.ledger.head ? `Event ${d.ledger.head.seq}, hash ${d.ledger.head.hash}` : "No events yet" },
            {
              label: "Latest signed checkpoint",
              value: d.ledger.latestCheckpoint ? `Event ${d.ledger.latestCheckpoint.seq}, hash ${d.ledger.latestCheckpoint.headHash}, at ${fmt(d.ledger.latestCheckpoint.at)}` : "None yet",
            },
          ],
        ],
      },
    ],
    jsonFilename: `person-export-${d.person.id.slice(0, 8)}-${day}.json`,
    legal: "Not legal advice.",
  };
}
