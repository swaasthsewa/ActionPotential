// The synthetic Seed (AC-R13.4, AC-R13.7, AC-R13.8, AC-R49.12, AC-R24.7, task 25.1).
// `buildSeed(at)` returns the whole demo data set as plain values, every date computed from the Clock reading `at`
// (never from the system time), so a Demo_Copy made today and one made next month tell the same story.
// Only reserved phone numbers (+91 99999 0xxxx) and reserved email domains (example.com, .test) appear here.
import { buildChat, type SeedChat } from "./whatsapp.ts";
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

export interface SeedStalledDeal {
  person: string;
  organisation: string;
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
        { name: "Priya Nair", organisation: "Nair Books", title: "Founder", email: "priya.nair@nair-books.example.com", phone: "+91 99999 01010", hot: true, note: "Interested in bulk chart paper, asked us to call after the fair" },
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
  const stalledDeal: SeedStalledDeal = {
    person: "Kabir Mehta",
    organisation: "Mehta Stationers",
    stage: "negotiating",
    stallReason: "went_quiet_after_price",
    valueQuoted: 400_000,
    lastInteractionAt: new Date(t - 120 * DAY_MS).toISOString(),
    lastMessageFrom: "them",
    messageCount: 10,
    meetingCount: 3,
    expectedScore: 82,
    summary: "Went quiet after the price, 4 months ago, score 82.",
  };
  return { workspaceName: WORKSPACE_NAME, builtAt: at.toISOString(), events, chat: buildChat(at), mailbox: buildMailbox(at), stalledDeal };
}
