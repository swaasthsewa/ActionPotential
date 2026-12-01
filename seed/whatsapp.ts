// Sample one-to-one WhatsApp chat (AC-R13.4, task 25.1): 600 Hinglish messages between the owner and Meera Kapoor.
// She names three other people, so the chat holds 4 people and 2 organisations, 3 quoted prices and 2 promises, one overdue.
// Linking facts for identity resolution (AC-R8.1, AC-R46.5, AC-R46.12): Meera writes her email address (the one she uses in the
// sample mailbox), and she gives Priya Nair's number (the one on Priya's card from the earlier expo). One budget remark is
// worded so that fixed rules cannot be sure it is an objection: it waits in the Review_Queue at low confidence (AC-R46.4).
// Every date is computed from the Clock reading passed in. Names, firms and numbers are invented.
const DAY_MS = 86_400_000;
export const CHAT_MESSAGE_COUNT = 600;
export const OWNER = "Anil Sharma";
export const COUNTERPART = "Meera Kapoor";
/** The address Meera uses in the sample mailbox (seed/mailbox.ts). */
export const COUNTERPART_EMAIL = "meera.kapoor@kapoor-school.example.com";
/** The number on Priya Nair's card from the earlier expo (seed/index.ts). */
export const PRIYA_PHONE = "+91 99999 01010";

export interface SeedFact {
  kind: "person" | "organisation" | "price" | "promise";
  value: string;
  /** 0-based index of the message that holds the quote (Evidence). */
  messageIndex: number;
  /** Promises only: ISO due date, relative to the Clock. */
  dueAt?: string;
  /** Promises only. */
  overdue?: boolean;
}

export interface SeedChat {
  text: string;
  messageCount: number;
  facts: SeedFact[];
}

const pad = (n: number): string => String(n).padStart(2, "0");
const dayMonth = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const stamp = (d: Date): string => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;

/** Small deterministic generator so the seed is the same on every build. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const OWNER_FILLER = [
  "Ji, abhi dekhta hoon.",
  "Theek hai, kal confirm karta hoon.",
  "Stock aa gaya hai, dispatch ke liye ready hai.",
  "Aap batayiye, kaunsa size chahiye?",
  "Dhanyavaad, order note kar liya.",
  "Ji bilkul, delivery Monday tak ho jayegi.",
  "Catalogue ka naya page bhej raha hoon.",
  "Koi dikkat ho to bata dijiye.",
  "Sample kaisa laga?",
  "Payment ka link bhej doon?",
];
const COUNTERPART_FILLER = [
  "Haan ji, theek hai.",
  "Accha, main dekhti hoon.",
  "Thoda time lagega, school mein meeting hai.",
  "Quality achhi lagi, bachchon ko pasand aayi.",
  "Kya discount milega?",
  "Okay, thanks.",
  "Delivery kab tak hogi?",
  "Mujhe photos bhej dijiye.",
  "Ji, samajh gayi.",
  "Principal se baat karti hoon.",
];

export function buildChat(at: Date): SeedChat {
  const rnd = lcg(20261201);
  // The chat ends 12 days before the Clock reading and runs back 60 days.
  const end = at.getTime() - 12 * DAY_MS;
  const start = end - 60 * DAY_MS;
  const step = (end - start) / (CHAT_MESSAGE_COUNT - 1);
  const dueOverdue = new Date(at.getTime() - 9 * DAY_MS).toISOString();
  const dueSoon = new Date(at.getTime() + 3 * DAY_MS).toISOString();

  // Key messages by index. Each one is the Evidence for a fact below.
  const key = new Map<number, { from: "owner" | "other"; text: string }>([
    [8, { from: "other", text: "Namaste Anil ji, Kapoor Public School ke liye notebooks aur art kits ka rate chahiye." }],
    [40, { from: "other", text: `Mera email ${COUNTERPART_EMAIL} hai, quotes wahan bhi bhej dijiye.` }],
    [60, { from: "owner", text: "Notebook bundle ka rate Rs 48,500 hai, delivery free." }],
    [140, { from: "other", text: "Meri colleague Sunita Verma ko bhi catalogue bhej dijiye, wo Verma Schools mein hain." }],
    [220, { from: "owner", text: "Art kit ka quote Rs 12,750 hai, 50 kits ke liye." }],
    [300, { from: "other", text: "Hamare accounts dekhte hain Rajiv Menon, unko invoice mein copy kar dena." }],
    [330, { from: "owner", text: "Main kal tak sample set bhej dunga, pakka." }],
    [380, { from: "other", text: "Budget abhi pakka nahi hai, shayad April ke baad hi final order ho payega." }],
    [420, { from: "owner", text: "Chart paper ka rate Rs 9,200 per carton hai." }],
    [500, { from: "other", text: `Priya Nair ka number ${PRIYA_PHONE} hai, Pune mein unki bookshop hai, chart paper ke liye unse baat kar lijiye.` }],
    // An explicit day and month (dueSoon): a weekday said 16 days ago would already be past, and the demo needs one promise not overdue.
    [560, { from: "owner", text: `${dayMonth(dueSoon)} tak revised quote bhej dunga, aap tab tak Principal se pooch lijiye.` }],
  ]);

  const lines: string[] = [];
  for (let i = 0; i < CHAT_MESSAGE_COUNT; i++) {
    const when = new Date(start + step * i);
    // Messages are placed within working hours so the clock reads like a real chat.
    when.setUTCHours(4 + Math.floor(rnd() * 11), Math.floor(rnd() * 60), 0, 0);
    const k = key.get(i);
    const fromOwner = k ? k.from === "owner" : rnd() < 0.5;
    const pool = fromOwner ? OWNER_FILLER : COUNTERPART_FILLER;
    const text = k ? k.text : pool[Math.floor(rnd() * pool.length)]!;
    lines.push(`${stamp(when)} - ${fromOwner ? OWNER : COUNTERPART}: ${text}`);
  }
  const facts: SeedFact[] = [
    { kind: "person", value: COUNTERPART, messageIndex: 8 },
    { kind: "organisation", value: "Kapoor Public School", messageIndex: 8 },
    { kind: "person", value: "Sunita Verma", messageIndex: 140 },
    { kind: "organisation", value: "Verma Schools", messageIndex: 140 },
    { kind: "person", value: "Rajiv Menon", messageIndex: 300 },
    { kind: "person", value: "Priya Nair", messageIndex: 500 },
    { kind: "price", value: "48500", messageIndex: 60 },
    { kind: "price", value: "12750", messageIndex: 220 },
    { kind: "price", value: "9200", messageIndex: 420 },
    { kind: "promise", value: "Send the sample set", messageIndex: 330, dueAt: dueOverdue, overdue: true },
    { kind: "promise", value: "Send the revised quote", messageIndex: 560, dueAt: dueSoon, overdue: false },
  ];
  return { text: lines.join("\n") + "\n", messageCount: CHAT_MESSAGE_COUNT, facts };
}
