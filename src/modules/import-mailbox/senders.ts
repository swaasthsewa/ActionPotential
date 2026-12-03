// One owner per sender (CR-02 W3-G7; CR2-R44.2; CR1-R50.9, CR-D09). Pure: no network, no clock, no AI call.
//
// A thread with one outside sender stays one Source_Item, exactly as before. A thread where more than one outside address
// wrote (a reply-all with a colleague, two buyers on one quote) becomes one Source_Item per outside sender: that sender's own
// mails and the user's mails, in thread order. Identity resolution then gives each sender their own person, and every fact
// read from a sender's mails stays with that sender. The user's own addresses (the ones ticked on the question, plus the
// business's addresses in Own_Identifiers) are never a sender: their mails are the user's ("From: You").
// A mail whose From has no address cannot be anyone's person by address; it stays with every part as context.
import type { ParsedMail } from "./index.ts";

/** The address in a From header, lower case, or null when it has none. */
export function fromAddress(from: string | null): string | null {
  if (!from) return null;
  const m = /<([^<>\s]+)>/.exec(from) ?? /([^\s<>"',;]+@[^\s<>"',;]+)/.exec(from);
  return m ? m[1].toLowerCase() : null;
}

export interface SenderPart {
  /** The outside sender this part belongs to (its address), or null for a thread with no outside address at all. */
  sender: string | null;
  /** The mails of this part, in thread order. */
  mails: ParsedMail[];
}

/** The outside addresses that wrote in a thread, in the order they first wrote. */
export function outsideSenders(mails: readonly ParsedMail[], own: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const m of mails) {
    const a = fromAddress(m.from);
    if (a !== null && !own.has(a) && !out.includes(a)) out.push(a);
  }
  return out;
}

/**
 * The parts of one thread: a single part holding every mail when at most one outside address wrote (the thread as before),
 * else one part per outside sender with their mails, the user's mails and any mail without an address.
 */
export function splitBySender(mails: readonly ParsedMail[], own: ReadonlySet<string>): SenderPart[] {
  const senders = outsideSenders(mails, own);
  if (senders.length <= 1) return [{ sender: senders[0] ?? null, mails: [...mails] }];
  return senders.map((sender) => ({
    sender,
    mails: mails.filter((m) => {
      const a = fromAddress(m.from);
      return a === null || a === sender || own.has(a);
    }),
  }));
}
