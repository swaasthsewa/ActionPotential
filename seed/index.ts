// The synthetic Seed (AC-R13.4, AC-R13.7, AC-R13.8, AC-R49.12, AC-R24.7, task 25.1).
// `buildSeed(at)` returns the whole demo data set as plain values, every date computed from the Clock reading `at`
// (never from the system time), so a Demo_Copy made today and one made next month tell the same story.
// Only reserved phone numbers (+91 99999 0xxxx) and reserved email domains (example.com, .test) appear here.
// CR1-R49.1 (CR-01 task 18.1) adds the dashboard cases (`cases`) and their two Events, without changing anything above them.
import { buildChat, PRIYA_PHONE, type SeedChat } from "./whatsapp.ts";
import { buildMailbox, type SeedMailbox } from "./mailbox.ts";

export const WORKSPACE_NAME = "Sharma Educational Supplies";
const DAY_MS = 86_400_000;

export type EventKind = "trade_show" | "institutional" | "college_fair";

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

/** `mumbai_expo` and `college_fair` hold only the owner copy's dashboard cases (SeedCase). */
export type SeedEventKey = "expo" | "earlier_expo" | "open_house" | "mumbai_expo" | "college_fair";

export interface SeedEvent {
  key: SeedEventKey;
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
  /** The line that states the quoted price: kept as a source item, which a confirmed price Fact quotes as its Evidence. */
  quotesPrice?: boolean;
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

// ---- Dashboard cases (CR1-R49.1, OD-V = B) ----
// People the new dashboards need and the seed above lacks. They are added next to the people above, never in place of them, and
// only to the owner's copy. None of them is in the sample chat or mailbox, so the imports leave them as they are.

export type SeedCaseKey = "withdrawn_quoted" | "minor_guardian" | "won_deal" | "owes_reply" | "hot_capture";

export interface SeedCasePerson {
  name: string;
  organisation: string | null;
  /** Null for a minor: the college fair form records none of the student's own contact details (AC-R38.2). */
  email: string | null;
  phone: string | null;
}

/**
 * How the person reached the business, which decides how the copy writes them (src/modules/demo/pg-store.ts):
 * - booth_form: the Visitor_Form at the Event, as the visitor, with follow-up ticked (one follow_up receipt per contact given, as
 *   the form records them), unless they are a minor;
 * - card: a card given at the Event for a follow-up (card_given receipt on email, staff member named);
 * - conversation: an earlier mail conversation (import_existing_conversation receipt on email, limited to its subject).
 */
export type SeedCaseSource =
  | { kind: "booth_form"; event: SeedEventKey }
  | { kind: "card"; event: SeedEventKey }
  | { kind: "conversation"; subject: string };

/** One dated line of the person's history, oldest first. */
export interface SeedCaseLine {
  channel: "email" | "whatsapp" | "meeting" | "event";
  /** `met` for a meeting at an Event (no message either way). */
  direction: "inbound" | "outbound" | "met";
  at: string;
  summary: string;
  /** The line that states the quoted price: kept as a source item, which a confirmed price Fact quotes as its Evidence. */
  quotesPrice?: boolean;
}

/** What a card says, printed top to bottom in this order (six lines, the layout of the card photo). */
export interface SeedCardText {
  name: string;
  title: string;
  organisation: string;
  phone: string;
  email: string;
  website: string;
}

/** The person's card captured at the source Event (the Event of `source`). */
export interface SeedCaseCapture {
  tag: "hot" | "warm" | "cold";
  agreement: "card_given" | "staff_verbal" | "not_asked";
  capturedAt: string;
  note: string;
  /**
   * When set, the card was read and waits for review: the read card (each field with its region) and the photo are kept until a
   * member confirms it, as the capture job keeps them (CR1-R34.1). Without it the capture holds only the fields, like the
   * captures of `events`.
   */
  card?: SeedCardText;
}

export interface SeedCaseDeal {
  /** `won` is a closed stage (migration 0022); the copy writer stores the deal open first and moves it to won. */
  stage: "new" | "quoted" | "won";
  /** Rupees. Null when nothing was quoted yet. */
  valueQuoted: number | null;
  /** The stall reason the Simulator reads for this history (tests/unit/seed-cases.test.ts), or null when it is not stalled. */
  stallReason: "went_quiet_after_price" | null;
}

export interface SeedCase {
  key: SeedCaseKey;
  person: SeedCasePerson;
  source: SeedCaseSource;
  /** people.minor_flag. A minor's booth form records no receipt: a guardian's consent is needed first (CR1-R46). */
  minor?: boolean;
  /**
   * A minor's Guardian_Request (CR1-R46.1): the guardian's phone or email the student gave on the college fair form. The copy
   * holds it as a pending request with its link.
   */
  guardian?: { contact: string };
  capture?: SeedCaseCapture;
  history: SeedCaseLine[];
  deal: SeedCaseDeal | null;
  /** They withdrew everything after their receipt was recorded, through the withdrawal service. */
  withdrawn?: boolean;
}

export interface Seed {
  workspaceName: string;
  /** The Clock reading the seed was built for. */
  builtAt: string;
  events: SeedEvent[];
  chat: SeedChat;
  mailbox: SeedMailbox;
  stalledDeal: SeedStalledDeal;
  /** Only the owner Demo_Persona's copy holds these (CR1-R49.1). */
  cases: SeedCase[];
}

const ymd = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
/** Rupees as written in Indian English, with lakh grouping: 185000 is "Rs 1,85,000". */
export const rupees = (n: number): string => `Rs ${n.toLocaleString("en-IN")}`;

/** The cases of CR1-R49.1. Event keys refer to `events`; every date is relative to the Clock reading `t`. */
function buildCases(t: number, events: SeedEvent[]): SeedCase[] {
  const ago = (days: number): string => new Date(t - days * DAY_MS).toISOString();
  const endOf = (key: SeedEventKey): string => `${events.find((e) => e.key === key)!.endsOn}T10:00:00Z`;
  return [
    {
      // A withdrawn person with a quoted deal: their open deal is stalled, so the revival list can show it as protected.
      key: "withdrawn_quoted",
      person: { name: "Ananya Rao", organisation: "Lotus Public Trust", email: "ananya.rao@lotus-trust.example.com", phone: "+91 99999 01050" },
      source: { kind: "conversation", subject: "Library sets for the trust schools" },
      withdrawn: true,
      history: [
        { channel: "email", direction: "inbound", at: ago(110), summary: "Asked for library book sets for the trust's three schools" },
        { channel: "email", direction: "outbound", at: ago(104), summary: "Sent the catalogue of library sets" },
        { channel: "email", direction: "inbound", at: ago(98), summary: "Asked for a price for three sets" },
        { channel: "email", direction: "outbound", at: ago(92), summary: `Quoted ${rupees(65_000)} for three library sets`, quotesPrice: true },
        { channel: "email", direction: "inbound", at: ago(86), summary: "Said the trustees will look at the quote" },
      ],
      deal: { stage: "quoted", valueQuoted: 65_000, stallReason: "went_quiet_after_price" },
    },
    {
      // A minor at a college fair: on the booth form he answered "No, I am under 18", so only his name and his mother's email
      // are recorded, as a pending Guardian_Request; nothing else is recorded until a guardian agrees (CR1-R46).
      key: "minor_guardian",
      person: { name: "Aarav Patel", organisation: null, email: null, phone: null },
      source: { kind: "booth_form", event: "college_fair" },
      minor: true,
      guardian: { contact: "kavita.patel@patel-family.example.com" },
      history: [{ channel: "event", direction: "met", at: endOf("college_fair"), summary: "Answered under 18 on the booth form" }],
      deal: null,
    },
    {
      // A won deal: the order was confirmed, then the deal was moved to won.
      key: "won_deal",
      person: { name: "Vikram Desai", organisation: "Narmada Publishers", email: "vikram@narmada-publishers.example.com", phone: "+91 99999 01052" },
      source: { kind: "conversation", subject: "Answer booklets for the exam season" },
      history: [
        { channel: "email", direction: "inbound", at: ago(40), summary: "Asked for 5,000 exam answer booklets" },
        { channel: "email", direction: "outbound", at: ago(34), summary: `Quoted ${rupees(185_000)} for 5,000 answer booklets`, quotesPrice: true },
        { channel: "meeting", direction: "outbound", at: ago(28), summary: "Met at their office to agree the delivery dates" },
        { channel: "email", direction: "inbound", at: ago(14), summary: "Confirmed the order at the quoted price" },
        { channel: "email", direction: "outbound", at: ago(12), summary: "Sent the order confirmation and the invoice" },
      ],
      deal: { stage: "won", valueQuoted: 185_000, stallReason: null },
    },
    {
      // "You owe a reply": their message is the last one, and the card they gave is a valid follow-up basis.
      key: "owes_reply",
      person: { name: "Suresh Kulkarni", organisation: "Deccan Vidya Mandir", email: "suresh.kulkarni@deccan-vidya.example.com", phone: "+91 99999 01053" },
      source: { kind: "card", event: "earlier_expo" },
      capture: { tag: "warm", agreement: "card_given", capturedAt: endOf("earlier_expo"), note: "Asked for science lab manuals for Classes 8 to 10" },
      history: [
        { channel: "email", direction: "outbound", at: ago(38), summary: "Sent the catalogue of science lab manuals" },
        { channel: "email", direction: "inbound", at: ago(30), summary: "Asked for a price for 400 lab manuals" },
        { channel: "email", direction: "outbound", at: ago(24), summary: `Quoted ${rupees(88_000)} for 400 lab manuals, delivery included`, quotesPrice: true },
        { channel: "email", direction: "inbound", at: ago(2), summary: "Asked if the quote still holds when they order in two lots" },
      ],
      deal: { stage: "quoted", valueQuoted: 88_000, stallReason: null },
    },
    {
      // A hot capture under 72 hours with a follow-up basis from the booth form. The card is read and kept for review, so the
      // card X-ray has a photo and regions in the copy.
      key: "hot_capture",
      person: { name: "Rohan Mehta", organisation: "Apex Engineering", email: "rohan.mehta@apex-engineering.example.com", phone: "+91 99999 01054" },
      source: { kind: "booth_form", event: "mumbai_expo" },
      capture: {
        tag: "hot",
        // He had already agreed on the booth form, so the staff member did not ask again.
        agreement: "not_asked",
        capturedAt: endOf("mumbai_expo"),
        note: "Needs drawing instrument boxes for 300 students, filled in the booth form",
        card: {
          name: "Rohan Mehta",
          title: "Purchase Manager",
          organisation: "Apex Engineering",
          phone: "+91 99999 01054",
          email: "rohan.mehta@apex-engineering.example.com",
          website: "www.apex-engineering.example.com",
        },
      },
      history: [],
      deal: { stage: "new", valueQuoted: null, stallReason: null },
    },
  ];
}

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
    // The two Events below hold only the owner copy's dashboard cases (buildCases), so their seed capture lists are empty.
    {
      // Ended the day after the Delhi expo opened: the Delhi expo stays the most recent trade show, the booth the demo visitor uses.
      key: "mumbai_expo",
      name: "Mumbai Stationery Expo",
      kind: "trade_show",
      venue: "Bombay Exhibition Centre, Goregaon, Mumbai (booth 4)",
      startsOn: ymd(t - 3 * DAY_MS),
      endsOn: ymd(t - 2 * DAY_MS),
      captures: [],
    },
    {
      key: "college_fair",
      name: "BrightFuture College Fair",
      kind: "college_fair",
      venue: "BrightFuture College, Pune",
      startsOn: ymd(t - 6 * DAY_MS),
      endsOn: ymd(t - 5 * DAY_MS),
      captures: [],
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
    { channel: "email", direction: "outbound", summary: "Quoted Rs 2,00,000 for the full order", quotesPrice: true },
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
  return { workspaceName: WORKSPACE_NAME, builtAt: at.toISOString(), events, chat: buildChat(at), mailbox: buildMailbox(at), stalledDeal, cases: buildCases(t, events) };
}
