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
    const who = chat ? chat[1].trim() : from ? from[1].trim() : null;
    if (who && who !== "You" && !/^(Date|Subject|To|Cc)$/i.test(who)) add("person", who, "high");
    const body = chat ? chat[2] : line;
    for (const m of body.matchAll(PRICE)) add("price", m[0], "medium");
    for (const m of body.matchAll(PROMISE)) add("promise", m[0], "medium");
    for (const m of body.matchAll(PROMISE_HI)) add("promise", m[0], "medium");
    for (const m of body.matchAll(NEED)) add("need", m[0], "medium");
    for (const m of body.matchAll(OBJECTION)) add("objection", m[0], "medium");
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
