// The synthetic Seed (AC-R13.4, AC-R13.7, AC-R13.8, AC-R49.12, AC-R24.7, task 25.1).
// `buildSeed(at)` returns the whole demo data set as plain values, every date computed from the Clock reading `at`
// (never from the system time), so a Demo_Copy made today and one made next month tell the same story.
// Only reserved phone numbers (+91 99999 0xxxx) and reserved email domains (example.com, .test) appear here.
import { buildChat, PRIYA_PHONE, type SeedChat } from "./whatsapp.ts";
import { buildMailbox, type SeedMailbox } from "./mailbox.ts";

export const WORKSPACE_NAME = "Sharma Educational Supplies";
const DAY_MS = 86_400_000;

export type EventKind = "trade_show" | "institutional";

export interface SeedCapture {
  name: string;
  organisation: string | null;
  title: string | null;
  email: string | null;
  phone: string | null;
  /** Tagged hot by the person who captured the card. */
  hot: boolean;
  note: string;
  /**
   * The card was already saved as a Person before the copy was made (AC-R13.7: Priya Nair from the earlier expo), so the copy
   * holds that Person with the card's email and phone, and the capture on their Timeline. Imports then join that Person.
   */
  savedAsPerson?: boolean;
}

export interface SeedEvent {
  key: "expo" | "earlier_expo" | "open_house";
  name: string;
  kind: EventKind;
  venue: string;
  /** Calendar dates (YYYY-MM-DD) in the Workspace's time zone, relative to the Clock. */
  startsOn: string;
  endsOn: string;
  captures: SeedCapture[];
}

/** One entry of the conversation behind the stalled deal, oldest first. */
export interface SeedDealLine {
  channel: "email" | "whatsapp" | "meeting";
  direction: "inbound" | "outbound";
  summary: string;
}

export interface SeedStalledDeal {
  person: string;
  organisation: string;
  email: string;
  /** Reserved range. The deal was talked over on WhatsApp too, so the seeded Basis covers both channels (AC-R46.7). */
  phone: string;
  /** messageCount messages and meetingCount meetings, oldest first; the last is theirs and is not a no. */
  history: SeedDealLine[];
  stage: "negotiating";
  stallReason: "went_quiet_after_price";
  /** Rupees. */
  valueQuoted: number;
  lastInteractionAt: string;
  lastMessageFrom: "them";
  messageCount: number;
  meetingCount: number;
  /** The revival score the Revival_Engine gives this deal at `at`. */
  expectedScore: number;
  /** The plain sentence the Revival list shows. */
  summary: string;
}

export interface Seed {
  workspaceName: string;
  /** The Clock reading the seed was built for. */
  builtAt: string;
  events: SeedEvent[];
  chat: SeedChat;
  mailbox: SeedMailbox;
  stalledDeal: SeedStalledDeal;
}

const ymd = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export function buildSeed(at: Date): Seed {
  const t = at.getTime();
  const events: SeedEvent[] = [
    {
      key: "expo",
      name: "Delhi Stationery Expo",
      kind: "trade_show",
      venue: "Pragati Maidan, New Delhi",
      startsOn: ymd(t - 2 * DAY_MS),
      // Ended the day before the Demo_Copy was created.
      endsOn: ymd(t - DAY_MS),
      captures: [
        { name: "Aarav Khanna", organisation: "Khanna Book Depot", title: "Owner", email: "aarav@khanna-books.example.com", phone: "+91 99999 01001", hot: true, note: "Wants 2,000 notebooks before term starts" },
        { name: "Bhavna Pillai", organisation: "Pillai International School", title: "Purchase head", email: "bhavna@pillai-school.example.com", phone: "+91 99999 01002", hot: true, note: "Asked for the art kit price list" },
        { name: "Chirag Oberoi", organisation: "Oberoi Traders", title: "Buyer", email: "chirag@oberoi-traders.example.com", phone: "+91 99999 01003", hot: false, note: "Browsing, took the catalogue" },
        { name: "Deepa Nambiar", organisation: "Nambiar Stores", title: null, email: null, phone: "+91 99999 01004", hot: false, note: "Card only, no email" },
        { name: "Eshaan Gill", organisation: "Gill Academy", title: "Administrator", email: "eshaan@gill-academy.example.com", phone: null, hot: true, note: "Needs a quote this week" },
      ],
    },
    {
      key: "earlier_expo",
      name: "Pune Book Fair",
      kind: "trade_show",
      venue: "Pune Exhibition Centre",
      startsOn: ymd(t - 42 * DAY_MS),
      endsOn: ymd(t - 40 * DAY_MS),
      captures: [
        { name: "Priya Nair", organisation: "Nair Books", title: "Founder", email: "priya.nair@nair-books.example.com", phone: PRIYA_PHONE, hot: true, note: "Interested in bulk chart paper, asked us to call after the fair", savedAsPerson: true },
      ],
    },
    {
      key: "open_house",
      name: "Greenfield School Open House",
      kind: "institutional",
      venue: "Greenfield School, Gurugram",
      startsOn: ymd(t - DAY_MS),
      endsOn: ymd(t - DAY_MS),
      captures: [
        { name: "Farah Siddiqui", organisation: null, title: "Parent", email: "farah@family.example.com", phone: "+91 99999 01020", hot: false, note: "Asked about admissions for Class 6" },
        { name: "Gaurav Bedi", organisation: null, title: "Parent", email: "gaurav@family.example.com", phone: null, hot: true, note: "Wants a campus visit" },
      ],
    },
  ];
  // 20 messages reach the depth cap of the score, so the four older mails of the sample mailbox (where the deal began) can join
  // this person without moving the score: 15 + 3.3 (one meeting) + 20 + 10 + 10 + 15 + 8.8 (Rs 2,00,000) = 82.
  const history: SeedDealLine[] = [
    { channel: "email", direction: "inbound", summary: "Asked for notebooks and art kits for 12 branches" },
    { channel: "email", direction: "outbound", summary: "Sent the catalogue and the bulk price list" },
    { channel: "meeting", direction: "outbound", summary: "Met at their office to go through the order" },
    { channel: "whatsapp", direction: "inbound", summary: "Asked about delivery to the branches" },
    { channel: "whatsapp", direction: "outbound", summary: "Confirmed delivery in two lots" },
    { channel: "whatsapp", direction: "inbound", summary: "Asked which notebook sizes we stock" },
    { channel: "whatsapp", direction: "outbound", summary: "Shared the size chart" },
    { channel: "email", direction: "inbound", summary: "Asked for a sample set" },
    { channel: "email", direction: "outbound", summary: "Sent the sample set" },
    { channel: "whatsapp", direction: "inbound", summary: "Said the samples reached the head office" },
    { channel: "whatsapp", direction: "outbound", summary: "Asked how the samples looked" },
    { channel: "email", direction: "inbound", summary: "Liked the samples and asked for a final quote" },
    { channel: "email", direction: "outbound", summary: "Asked how many units each branch needs" },
    { channel: "email", direction: "inbound", summary: "Sent the quantities for each branch" },
    { channel: "email", direction: "outbound", summary: "Quoted Rs 2,00,000 for the full order" },
    { channel: "whatsapp", direction: "inbound", summary: "Asked if delivery is included in the quote" },
    { channel: "whatsapp", direction: "outbound", summary: "Confirmed delivery is included" },
    { channel: "email", direction: "inbound", summary: "Asked about the credit period" },
    { channel: "email", direction: "outbound", summary: "Shared the credit terms" },
    { channel: "email", direction: "outbound", summary: "Asked if the quote works for them" },
    { channel: "email", direction: "inbound", summary: "Said they will review the quote with their partner" },
  ];
  const stalledDeal: SeedStalledDeal = {
    person: "Kabir Mehta",
    organisation: "Mehta Stationers",
    email: "kabir@mehta-stationers.example.com",
    phone: "+91 99999 01040",
    history,
    stage: "negotiating",
    stallReason: "went_quiet_after_price",
    valueQuoted: 200_000,
    lastInteractionAt: new Date(t - 120 * DAY_MS).toISOString(),
    lastMessageFrom: "them",
    messageCount: history.filter((h) => h.channel !== "meeting").length,
    meetingCount: history.filter((h) => h.channel === "meeting").length,
    expectedScore: 82,
    summary: "Went quiet after the price, 4 months ago, score 82.",
  };
  return { workspaceName: WORKSPACE_NAME, builtAt: at.toISOString(), events, chat: buildChat(at), mailbox: buildMailbox(at), stalledDeal };
}
