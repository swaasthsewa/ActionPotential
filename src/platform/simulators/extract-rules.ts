// Simulated chat_extract and email_extract (Sandbox_Mode only; docs/decisions.md 2026-12-01). Fixed rules, no model, no network.
// Each fact quotes its source exactly, so the Gateway's evidence check runs on it like on model output. The UI labels every fact
// from here *Simulated*. Lines are read as "[date] Sender: text" (chat windows) or "From: x" headers (mail threads); "You" is the user.

export interface RuleFact {
  kind: "person" | "organisation" | "need" | "price" | "promise" | "objection";
  value: string;
  quote: string;
  sourceId: string;
  confidence: "high" | "medium" | "low";
}

const SOURCE = /^\[source ([^\]\n]+)\]$/;

/** Splits the Gateway data block back into its sources. */
export function sourcesOf(data: string): { id: string; text: string }[] {
  const lines = data.split("\n");
  const out: { id: string; lines: string[] }[] = [];
  for (const line of lines) {
    if (/^<\/?untrusted_data/.test(line)) continue;
    const m = SOURCE.exec(line);
    if (m) out.push({ id: m[1], lines: [] });
    else if (out.length > 0) out[out.length - 1].lines.push(line);
  }
  return out.map((s) => ({ id: s.id, text: s.lines.join("\n") }));
}

const CHAT_LINE = /^(?:\[[^\]]*\]\s*)?([^:\n]{1,60}):\s(.*)$/;
const FROM_LINE = /^From:\s*(.+)$/;
const PRICE = /(?:₹|Rs\.?|INR|USD|\$)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:lakh|lakhs|crore|k)\b)?(?:\s(?:for|per)\s(?:\d+\s)?[a-z]+)?/gi;
const PROMISE = /\b(?:I(?:'ll| will)|we(?:'ll| will)|will send|will share|will call|will confirm)\b[^.!?\n]{3,80}/gi;
/** Hinglish promises: "Main kal tak sample set bhej dunga", "Friday tak revised quote bhej dunga". */
const PROMISE_HI = /(?:[^.!?,\n]{0,40}\s)?(?:bhej|kar|de|bata|confirm kar)\s(?:dunga|dungi|denge|doonga|doongi|deta hoon|deti hoon)\b/gi;
/** A full name mentioned in the text, for example "Meri colleague Sunita Verma". */
const NAME = /\b[A-Z][a-z]{2,}\s[A-Z][a-z]{1,}\b/g;
const NOT_NAME = /^(?:Namaste|Hello|Hi|Dear|Thanks|Thank|Good|Okay|Ok|Regards|Best|Happy|Re|Fwd|Subject|Date|From)\b/;
const NEED = /\b(?:we need|need|looking for|require|requirement for)\b[^.!?\n]{3,80}/gi;
const OBJECTION = /\b(?:too expensive|over budget|no budget|budget approval|budget is|not now|after (?:April|March|the exams|Diwali))\b[^.!?\n]{0,60}/gi;
/**
 * A Hinglish hedge about budget or timing ("Budget abhi pakka nahi hai, shayad April ke baad"). Fixed rules cannot tell a firm
 * objection from a passing remark here, so the fact is low confidence and waits in the Review_Queue (AC-R7.1, AC-R31.6).
 */
const OBJECTION_HI = /\b(?:budget|paisa|payment)\b[^.!?\n]{0,40}?\b(?:pakka nahi|abhi nahi|tight hai|kam hai)\b[^.!?\n]{0,60}/gi;
const ORG = /\b(?:[A-Z][\w&.-]*\s){0,4}(?:School|Schools|College|University|Academy|Institute|Ltd|Pvt Ltd|Private Limited|LLP|Traders|Enterprises|Supplies)\b/g;

const clean = (s: string): string => s.trim().replace(/[,;:\s]+$/, "");

function factsFrom(src: { id: string; text: string }): RuleFact[] {
  const facts: RuleFact[] = [];
  const seen = new Set<string>();
  // The value is the matched words; the quote is the whole line they came from, so the Evidence shows who said it and when.
  let line = "";
  const add = (kind: RuleFact["kind"], match: string, confidence: RuleFact["confidence"]) => {
    const v = clean(match);
    const quote = line.trim().slice(0, 1000);
    if (v.length < 2 || !quote.includes(v) || !src.text.includes(quote)) return;
    const key = `${kind}\u0000${v.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    facts.push({ kind, value: v, quote, sourceId: src.id, confidence });
  };
  for (line of src.text.split("\n")) {
    const chat = CHAT_LINE.exec(line);
    const from = FROM_LINE.exec(line);
    // A "From:" header names the sender (without the <address>); read it before the chat rule, which would take "From" as a name.
    const who = from ? from[1].replace(/<[^<>]*>/g, "").replace(/"/g, "").trim() : chat ? chat[1].trim() : null;
    if (who && who !== "You" && !/^(From|Date|Subject|To|Cc)$/i.test(who)) add("person", who, "high");
    const body = chat ? chat[2] : line;
    for (const m of body.matchAll(PRICE)) add("price", m[0], "medium");
    for (const m of body.matchAll(PROMISE)) add("promise", m[0], "medium");
    for (const m of body.matchAll(PROMISE_HI)) add("promise", m[0], "medium");
    for (const m of body.matchAll(NEED)) add("need", m[0], "medium");
    for (const m of body.matchAll(OBJECTION)) add("objection", m[0], "medium");
    for (const m of body.matchAll(OBJECTION_HI)) add("objection", m[0], "low");
    const orgs = [...body.matchAll(ORG)].map((m) => m[0]);
    for (const o of orgs) add("organisation", o, "medium");
    for (const m of body.matchAll(NAME)) {
      const name = m[0];
      if (NOT_NAME.test(name) || name === who || orgs.some((o) => o.includes(name))) continue;
      add("person", name, "medium");
    }
  }
  return facts;
}

/** Output in the chat_extract and email_extract schema shape. */
export function simulateExtract(data: string): { facts: RuleFact[] } {
  return { facts: sourcesOf(data).flatMap(factsFrom) };
}

export const RULE_PURPOSES: ReadonlySet<string> = new Set(["chat_extract", "email_extract"]);

/**
 * Simulated card_extract: names each card region by fixed rules (email, phone, website, a title word, an organisation word,
 * else the first region is the name). Output in the card_extract schema shape; every value is its region's own text.
 */
export function simulateCard(data: string): { fields: { name: string; value: string; confidence: number; region: string }[] } {
  const fields: { name: string; value: string; confidence: number; region: string }[] = [];
  const taken = new Set<string>();
  const put = (name: string, value: string, region: string, confidence: number) => {
    if (taken.has(name) && name !== "phone" && name !== "email") return;
    taken.add(name);
    fields.push({ name, value, confidence, region });
  };
  const regions = sourcesOf(data).map((s) => ({ id: s.id, text: s.text.trim() })).filter((r) => r.text !== "");
  for (const r of regions) {
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.text)) put("email", r.text, r.id, 0.95);
    else if (/^\+?[\d\s()-]{8,}$/.test(r.text)) put("phone", r.text, r.id, 0.9);
    else if (/^(https?:\/\/|www\.)/i.test(r.text)) put("website", r.text, r.id, 0.9);
    else if (/\b(Head|Principal|Manager|Director|Officer|Coordinator|Administrator|Owner|Founder|Teacher|Lead)\b/.test(r.text)) put("title", r.text, r.id, 0.8);
    else if (/\b(School|College|University|Academy|Institute|Ltd|Stationers|Depot|Traders|Supplies|Enterprises)\b/.test(r.text)) put("organisation", r.text, r.id, 0.85);
    else if (!taken.has("name")) put("name", r.text, r.id, 0.85);
  }
  return { fields };
}

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;
const STALL_WORDS: Record<string, string> = {
  went_quiet_after_price: "the price",
  waiting_for_budget: "your budget",
  decision_maker_changed: "who decides",
  timing: "the timing",
  our_follow_up_stopped: "our follow-up",
  question_unanswered: "your question",
};

/**
 * Simulated follow_up_draft: a short thank-you that names the person (fact:person) and the Event (fact:event), asks one easy
 * question and gives a way to say no. It states no number that is not in a source, so the draft guard passes.
 */
export function simulateFollowUp(data: string): { body: string; evidence_refs: string[] } {
  const src = new Map(sourcesOf(data).map((s) => [s.id, s.text.trim()]));
  const first = (src.get("fact:person") ?? "").split(/\s+/)[0];
  const event = src.get("fact:event");
  const refs = ["fact:person", "fact:event"].filter((id) => src.has(id));
  const body = `${first ? `Hi ${first}` : "Hello"}, thank you for stopping by our stall${event ? ` at ${event}` : ""}. Would you like me to send our catalogue and price list? If you would rather not hear from us, just say so.`;
  return { body, evidence_refs: refs.length > 0 ? refs : [...src.keys()].slice(0, 1) };
}

/**
 * Simulated revival_draft: gives the user's reason to talk now, names the earlier conversation through the stall reason, asks
 * one easy question and offers a clear way to say no. A confirmed fact is cited as Evidence. Its text names the earlier
 * conversation only when no reason was given: the reason (a why-now chip, CR1-R36.3) already refers to the fact, and a stored
 * quote such as "Quoted Rs 2,00,000 for the full order" does not read as a sentence to the person. Kept to 70 words: the fact
 * clause is dropped first when the text is long.
 */
export function simulateRevival(data: string): { body: string; evidence_refs: string[] } {
  const sources = sourcesOf(data);
  const facts = sources.filter((s) => s.id.startsWith("fact:"));
  const now = sources.find((s) => s.id === "context:now")?.text.trim() ?? "";
  const stall = STALL_WORDS[sources.find((s) => s.id === "context:stall")?.text.trim() ?? ""] ?? null;
  const fact = facts[facts.length - 1];
  const earlier = fact && !now ? `When we last spoke, you ${fact.text.trim().replace(/^[A-Z]/, (c) => c.toLowerCase()).replace(/\.$/, "")}.` : "";
  const ask = stall ? `Would it help to talk about ${stall} again?` : "Would a short call this week suit you?";
  const end = "If now is not a good time, just tell me and I will not follow up.";
  let body = ["Hello,", earlier, now, ask, end].filter(Boolean).join(" ");
  if (words(body) > 70) body = ["Hello,", now, ask, end].filter(Boolean).join(" ");
  if (words(body) > 70) body = ["Hello,", ask, end].join(" ");
  const refs = fact ? [fact.id] : sources.filter((s) => s.id === "context:now").map((s) => s.id);
  return { body, evidence_refs: refs };
}

/** Price talk in an interaction summary or message: a quoted amount, or the words price, quote, rate. */
const PRICE_TALK = /(?:₹|Rs\.?|INR)\s?\d[\d,]*|\b(?:price|prices|priced|quote|quoted|quotation|rate|rates)\b/i;

/**
 * Simulated stall_reason (Sandbox_Mode only): `went_quiet_after_price` when one of the recent items talks about the price,
 * quoting that item; otherwise `unclear` at low confidence, which the schema keeps as `unclear`. Without this rule every
 * Simulator run of the daily revival job read the demo's stalled deal as unclear and rescored it (82 became 77).
 */
export function simulateStallReason(data: string): { reason: string; quote: string; sourceId: string; confidence: "low" | "medium" } {
  for (const s of sourcesOf(data)) {
    const text = s.text.trim();
    if (text && PRICE_TALK.test(text)) return { reason: "went_quiet_after_price", quote: text.slice(0, 1000), sourceId: s.id, confidence: "medium" };
  }
  return { reason: "unclear", quote: "", sourceId: "", confidence: "low" };
}
