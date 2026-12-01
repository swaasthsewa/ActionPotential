// Sample mailbox (AC-R13.4, task 25.1): 140 mails, 96 skipped as newsletters, the other 44 in 9 threads, one of which
// "You owe a reply". Addresses use example.com and .test only. Every date is computed from the Clock reading passed in.
const DAY_MS = 86_400_000;
export const MAIL_COUNT = 140;
export const NEWSLETTER_COUNT = 96;
export const THREAD_COUNT = 9;
export const OWNER_ADDRESS = "anil@sharma-supplies.test";
/** Subject of the thread whose last mail is from the other side and unanswered. */
export const OWED_REPLY_SUBJECT = "Revised quote for lab notebooks";

export interface SeedMailbox {
  mbox: string;
  mailCount: number;
  newsletters: number;
  threads: number;
  owedReplySubject: string;
}

const RFC_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const RFC_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number): string => String(n).padStart(2, "0");
const rfc = (d: Date): string => `${RFC_DAYS[d.getUTCDay()]}, ${pad(d.getUTCDate())} ${RFC_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00 +0000`;

interface Mail {
  from: string;
  to: string;
  subject: string;
  at: Date;
  id: string;
  inReplyTo?: string;
  extra?: string[];
  body: string;
}

/** mbox "From_" separator time, asctime style: "Mon Mar 25 10:00:00 2024". */
const asctime = (d: Date): string => `${RFC_DAYS[d.getUTCDay()]} ${RFC_MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, " ")} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00 ${d.getUTCFullYear()}`;

const render = (m: Mail): string => {
  const head = [`From: ${m.from}`, `To: ${m.to}`, `Subject: ${m.subject}`, `Date: ${rfc(m.at)}`, `Message-ID: <${m.id}>`];
  if (m.inReplyTo) head.push(`In-Reply-To: <${m.inReplyTo}>`, `References: <${m.inReplyTo}>`);
  head.push(...(m.extra ?? []));
  return `From ${m.from.replace(/.*<|>.*/g, "")} ${asctime(m.at)}\n${head.join("\n")}\n\n${m.body}\n`;
};

/**
 * Nine threads with 44 mails in all. Each thread alternates a customer and the owner, and the owner has the last word except in
 * one. Kabir Mehta's thread is where the stalled deal began, about eight months ago (`newestDaysAgo`), before the conversation
 * the seed records for that deal; the others are recent. Priya Nair writes from the address on her expo card.
 */
const THREADS: Array<{ subject: string; who: string; address: string; mails: number; lastFromThem?: boolean; newestDaysAgo?: number }> = [
  { subject: OWED_REPLY_SUBJECT, who: "Meera Kapoor", address: "meera.kapoor@kapoor-school.example.com", mails: 5, lastFromThem: true },
  { subject: "Art kits for the annual day", who: "Sunita Verma", address: "sunita@verma-schools.example.com", mails: 6 },
  { subject: "Delivery slot for chart paper", who: "Tanvir Ali", address: "tanvir@kapoor-school.example.com", mails: 4 },
  { subject: "Invoice copy request", who: "Rajiv Menon", address: "rajiv@kapoor-school.example.com", mails: 5 },
  { subject: "Catalogue for the new term", who: "Kabir Mehta", address: "kabir@mehta-stationers.example.com", mails: 4, newestDaysAgo: 250 },
  { subject: "Sample pens feedback", who: "Divya Rao", address: "divya@rao-traders.example.com", mails: 5 },
  { subject: "Bulk order of geometry boxes", who: "Imran Sheikh", address: "imran@sheikh-books.example.com", mails: 5 },
  { subject: "Return of damaged cartons", who: "Neha Iyer", address: "neha@iyer-stores.example.com", mails: 5 },
  { subject: "Bulk chart paper order", who: "Priya Nair", address: "priya.nair@nair-books.example.com", mails: 5 },
];

export function buildMailbox(at: Date): SeedMailbox {
  const out: string[] = [];
  let kept = 0;
  THREADS.forEach((t, ti) => {
    let prev: string | undefined;
    for (let i = 0; i < t.mails; i++) {
      // Mails alternate, anchored at the newest: only the owed-reply thread ends with a mail from the other side.
      const fromThem = (t.mails - 1 - i) % 2 === 0 ? t.lastFromThem === true : t.lastFromThem !== true;
      const id = `t${ti}m${i}@sharma-supplies.test`;
      // Newest mail of a thread is 2 to 10 days old; earlier ones go back a day or two each.
      const age = (t.newestDaysAgo ?? 2 + ti) * DAY_MS + (t.mails - 1 - i) * 2 * DAY_MS;
      out.push(
        render({
          from: fromThem ? `${t.who} <${t.address}>` : `Anil Sharma <${OWNER_ADDRESS}>`,
          to: fromThem ? OWNER_ADDRESS : t.address,
          subject: i === 0 ? t.subject : `Re: ${t.subject}`,
          at: new Date(at.getTime() - age),
          id,
          inReplyTo: prev,
          body: fromThem ? `Namaste, ${t.subject.toLowerCase()} ke baare mein ek sawal hai. Kripya batayiye.\n\nRegards,\n${t.who}` : "Ji, details bhej raha hoon. Kal tak confirm kar dunga.\n\nAnil",
        }),
      );
      prev = id;
      kept++;
    }
  });
  for (let n = 0; n < NEWSLETTER_COUNT; n++) {
    out.push(
      render({
        from: `Deals Weekly <news${n % 8}@promo-list.example.com>`,
        to: OWNER_ADDRESS,
        subject: `Weekly deals, issue ${n + 1}`,
        at: new Date(at.getTime() - (1 + (n % 60)) * DAY_MS),
        id: `news${n}@promo-list.example.com`,
        extra: ["List-Unsubscribe: <mailto:unsubscribe@promo-list.example.com>", "Precedence: bulk"],
        body: "This week's offers on stationery. Unsubscribe any time.",
      }),
    );
  }
  return { mbox: out.join("\n"), mailCount: kept + NEWSLETTER_COUNT, newsletters: NEWSLETTER_COUNT, threads: THREADS.length, owedReplySubject: OWED_REPLY_SUBJECT };
}
