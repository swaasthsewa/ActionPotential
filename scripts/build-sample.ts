// Builds Sample_Data for the public Showcase_Pages (CR-01 task 36.1; CR1-R25.2, CR1-P5, Addendum 15.7 and 15.14 D1).
// Runs at `prebuild`. It builds the seed for a fixed Clock reading, then runs the same pure steps a demo copy runs, in memory and
// with no database: the chat and mailbox parsers, the Simulator extract rules, the card rules, identity resolution and the
// revival score. It writes generated/sample-data.json, which is committed, so a build works without running this script, and
// tests/unit/build-sample.test.ts fails when the committed file differs from what this would write.
// Usage: build-sample.ts [--check]   (--check exits 1 when generated/sample-data.json is out of date)
//
// The sample is the owner's demo copy after its two sample imports ("Import the sample chat" and "Import the sample mailbox"),
// plus the booth cards of the seed's Events read as cards:
// - people rows of the copy (src/modules/demo/pg-store.ts): the saved card of Priya Nair, the stalled deal, the five cases;
// - the 600-message chat in windows of 150 with 20 overlap, and the mailbox's 9 threads after its 96 newsletters are skipped;
// - each booth card as a card source, read by the Simulator card rules.
// Receipts follow the copy: the seeded ones, then one import receipt per active person who owns an imported mail thread (email)
// or chat (when the chat gives a phone number). Withdrawn people and minors get none.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { isMain } from "./lib/files.ts";
import { buildSeed, rupees, type Seed, type SeedCase } from "../seed/index.ts";
import { OWNER } from "../seed/whatsapp.ts";
import { OWNER_ADDRESS } from "../seed/mailbox.ts";
import { parse } from "../src/modules/import-whatsapp/index.ts";
import { parseMailbox, type MailboxResult } from "../src/modules/import-mailbox/index.ts";
import { chatWindows } from "../src/modules/imports/index.ts";
import { chatConversationKey, contactFacts } from "../src/modules/imports/conversation.ts";
import { identityItems, mentionItemId } from "../src/modules/extract/pipeline/index.ts";
import { createIdentityResolver, createInMemoryIdentityStore, type IdentityPerson, type SourceItem as IdentitySource } from "../src/modules/identity/index.ts";
import { wrapData } from "../src/platform/ai-gateway/index.ts";
import { simulateCard, simulateExtract } from "../src/platform/simulators/extract-rules.ts";
import { columnOf, type DealStage } from "../src/modules/pipeline/board.ts";
import { detectStalled, score, type Opportunity } from "../src/modules/revival/index.ts";
import { dealHistory } from "../src/modules/demo/pg-store.ts";
import { SKIP_REASON_TEXT } from "../src/views/import-flows.ts";
import { FUNNEL_LABELS, FUNNEL_STAGES } from "../src/views/pipeline-board.ts";
import { demoStartHref } from "../src/views/demo-next.ts";
import type { SampleConsent, SampleData, SampleFact, SampleFunnelStage, SamplePerson, SampleSource, SampleSourceKind } from "../src/views/sample-data.ts";
import type { CurtainSample, PlaygroundPreset, VennCounts } from "../components/showcase/types.ts";

/** The fixed Clock reading of the sample. Never the build machine's time, so every build writes the same file. */
export const SAMPLE_AT = new Date("2026-12-01T09:00:00.000Z");
export const SAMPLE_PATH = join(import.meta.dirname, "..", "generated", "sample-data.json");

const DAY_MS = 86_400_000;
const CTX = { workspaceId: "sample", clockOffsetDays: 0 };
const STALL_WINDOW_DAYS = 45;
/** The person the X-ray curtain shows: stitched from her card, the sample chat and the sample mailbox. */
const CURTAIN_PERSON = "Priya Nair";
/** How many raw chat lines the curtain shows, ending at the line that joins the curtain person. */
const CURTAIN_CHAT_LINES = 5;
const CURTAIN_NOISE_SENDERS = 3;

// ─── The three playground presets (Addendum 15.14 D1 "Playground"). Synthetic: invented names, reserved domains and numbers ───

export const PRESETS: PlaygroundPreset[] = [
  {
    id: "hinglish",
    label: "Hinglish WhatsApp + ₹ price",
    text: [
      "14/11/2026, 10:42 - Ritu Malhotra: Namaste ji, Malhotra Public School ke liye 300 drawing kits ka rate chahiye.",
      "14/11/2026, 10:45 - You: Ji, 300 kits ka rate ₹18,500 hai, delivery free.",
      "14/11/2026, 10:47 - Ritu Malhotra: Theek hai, Principal se baat karke batati hoon.",
      "14/11/2026, 10:48 - You: Main Friday tak sample kit bhej dunga.",
    ].join("\n"),
  },
  {
    id: "email",
    label: "Industrial machinery .eml thread",
    text: [
      "From: Harish Gupta <harish.gupta@gupta-engineering.example.com>",
      "To: sales@sharma-supplies.test",
      "Subject: Re: Quotation for two CNC lathes",
      "",
      "Thank you for the visit. The quote of Rs 4.5 lakh per lathe works for us if installation is included.",
      "We will share the purchase order by Monday after our board meeting.",
      "",
      "Regards,",
      "Harish Gupta, Gupta Engineering Works",
    ].join("\n"),
  },
  {
    id: "minor",
    label: "College fair minor (under 18, guardian gate)",
    text: [
      "BrightFuture College Fair, booth form",
      "Name: Ishita Verma",
      "Age: 17",
      "Class: 12 (Science)",
      "Interested in: B.Sc. Computer Science",
      "Guardian consent: pending",
      "Phone: +91 99999 01090",
    ].join("\n"),
  },
];

// ─── Small helpers ───

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const daysBetween = (fromIso: string, to: Date): number => Math.floor((to.getTime() - new Date(fromIso).getTime()) / DAY_MS);
const KIND_ORDER: SampleSourceKind[] = ["card", "chat_window", "mail_thread", "record"];

interface Source extends SampleSource {
  text: string;
  conversation: string | null;
}

interface RawFact {
  kind: string;
  value: string;
  quote: string;
  sourceId: string;
  region: string | null;
  confidence: "high" | "medium";
}

/** The facts a source gives, as the import pipeline keeps them: rule facts plus the contact facts, quoting the source exactly, low confidence left for Review. */
function extractedFacts(src: Source): RawFact[] {
  const ruled = [...simulateExtract(wrapData([{ id: src.id, text: src.text }])).facts, ...contactFacts(src).map((f) => ({ ...f, sourceId: src.id }))];
  const out: RawFact[] = [];
  for (const f of ruled) {
    if (f.sourceId !== src.id || !f.quote || !src.text.includes(f.quote)) continue;
    if (f.confidence !== "high" && f.confidence !== "medium") continue;
    out.push({ kind: f.kind, value: f.value, quote: f.quote, sourceId: src.id, region: null, confidence: f.confidence });
  }
  return out;
}

/** A card read by the Simulator card rules: each field is its region's own text. */
function cardFacts(sourceId: string, lines: string[]): RawFact[] {
  const regions = lines.map((text, i) => ({ id: `${sourceId}#r${i + 1}`, text }));
  return simulateCard(wrapData(regions)).fields.map((f) => ({
    kind: f.name,
    value: f.value,
    quote: f.value,
    sourceId,
    region: f.region,
    confidence: f.confidence >= 0.85 ? ("high" as const) : ("medium" as const),
  }));
}

/** The mailbox's threads as the import writes them (src/modules/imports/index.ts answerMailbox): the user's mail is "From: You". */
function mailThreads(r: MailboxResult): { text: string; other: string | null; at: string | null; subject: string }[] {
  const own = new Set([OWNER_ADDRESS]);
  const addressOf = (from: string | null): string | null => (from ? (/<([^<>\s]+)>/.exec(from)?.[1] ?? null)?.toLowerCase() ?? null : null);
  const byIndex = new Map(r.kept.map((m) => [m.index, m] as const));
  const out: { text: string; other: string | null; at: string | null; subject: string }[] = [];
  for (const t of r.threads) {
    const mails = t.mailIndexes.map((i) => byIndex.get(i)).filter((m) => m !== undefined);
    if (mails.length === 0) continue;
    const other = mails.map((m) => addressOf(m.from)).find((x) => x !== null && !own.has(x)) ?? null;
    const text = mails
      .map((m) => {
        const a = addressOf(m.from);
        return `From: ${a !== null && own.has(a) ? "You" : (m.from ?? "Unknown")}\nDate: ${m.at ?? "unknown"}\nSubject: ${m.subject}\n\n${m.body}`;
      })
      .join("\n\n");
    if (text.trim()) out.push({ text, other, at: mails[0].at, subject: mails[0].subject.replace(/^Re:\s*/i, "") });
  }
  return out;
}

// ─── The demo copy's people rows (anchors) ───

interface Anchor {
  slug: string;
  item: IdentitySource;
  /** The record and card sources the copy holds for this person. */
  sources: Source[];
  facts: RawFact[];
  consent: "seeded" | "withdrawn" | "minor" | "none";
  seededReceipts: { channel: "email" | "whatsapp"; basis: string }[];
}

function caseAnchor(c: SeedCase, seed: Seed): Anchor {
  const p = c.person;
  const s = slug(p.name);
  const record: Source = {
    id: `record-${s}`,
    kind: "record",
    label: c.source.kind === "conversation" ? `Earlier mail with ${p.name}: ${c.source.subject.toLowerCase()}` : `${p.name} at ${seed.events.find((e) => c.source.kind !== "conversation" && e.key === c.source.event)?.name ?? "an Event"}`,
    occurredAt: c.history[0]?.at ?? c.capture?.capturedAt ?? null,
    text: c.history.map((h) => h.summary).join("\n"),
    conversation: null,
  };
  const sources: Source[] = [record];
  const facts: RawFact[] = [];
  // The copy keeps the line that quotes the price as a confirmed price Fact (src/modules/demo/pg-store.ts loadSeedCase).
  const priceLine = c.history.find((h) => h.quotesPrice);
  if (priceLine && c.deal?.valueQuoted != null) facts.push({ kind: "price", value: rupees(c.deal.valueQuoted), quote: priceLine.summary, sourceId: record.id, region: null, confidence: "high" });
  if (c.capture?.card) {
    const k = c.capture.card;
    const card: Source = { id: `card-${s}`, kind: "card", label: `Card of ${p.name}, read for review`, occurredAt: c.capture.capturedAt, text: "", conversation: null };
    card.text = [k.name, k.title, k.organisation, k.phone, k.email, k.website].join("\n");
    sources.push(card);
    facts.push(...cardFacts(card.id, card.text.split("\n")));
  }
  const receipts: Anchor["seededReceipts"] = [];
  if (!c.minor) {
    if (c.source.kind === "conversation") receipts.push({ channel: "email", basis: `Earlier conversation on email: ${c.source.subject.toLowerCase()}` });
    else if (c.source.kind === "card") receipts.push({ channel: "email", basis: "Card given at the booth for a follow-up, on email" });
    else receipts.push({ channel: "email", basis: "Booth form with follow-up ticked, on email" }, { channel: "whatsapp", basis: "Booth form with follow-up ticked, on WhatsApp" });
  }
  return {
    slug: s,
    item: { id: `anchor:${s}`, personId: s, name: p.name, organisation: p.organisation, email: p.email, phone: p.phone },
    sources,
    facts,
    consent: c.minor ? "minor" : c.withdrawn ? "withdrawn" : "seeded",
    seededReceipts: receipts,
  };
}

function anchors(seed: Seed): Anchor[] {
  const out: Anchor[] = [];
  for (const e of seed.events) {
    for (const c of e.captures.filter((x) => x.savedAsPerson)) {
      const s = slug(c.name);
      const lines = [c.name, c.title, c.organisation, c.phone, c.email].filter((x): x is string => !!x);
      const card: Source = { id: `card-${s}`, kind: "card", label: `Card of ${c.name}, ${e.name}`, occurredAt: `${e.endsOn}T10:00:00.000Z`, text: lines.join("\n"), conversation: null };
      // A saved card holds no Basis: it says nothing about consent to messages.
      out.push({ slug: s, item: { id: `anchor:${s}`, personId: s, name: c.name, organisation: c.organisation, email: c.email, phone: c.phone }, sources: [card], facts: cardFacts(card.id, lines), consent: "none", seededReceipts: [] });
    }
  }
  const d = seed.stalledDeal;
  const s = slug(d.person);
  const history = dealHistory(d);
  const record: Source = { id: `record-${s}`, kind: "record", label: `Conversation with ${d.person} on email, WhatsApp and one meeting`, occurredAt: history[0]?.at ?? null, text: history.map((h) => h.summary).join("\n"), conversation: null };
  const quoted = history.find((h) => /Quoted Rs/.test(h.summary));
  out.push({
    slug: s,
    item: { id: `anchor:${s}`, personId: s, name: d.person, organisation: d.organisation, email: d.email, phone: d.phone },
    sources: [record],
    facts: quoted ? [{ kind: "price", value: rupees(d.valueQuoted), quote: quoted.summary, sourceId: record.id, region: null, confidence: "high" }] : [],
    consent: "seeded",
    seededReceipts: [
      { channel: "email", basis: "Earlier conversation on email: catalogue for the new term" },
      { channel: "whatsapp", basis: `Earlier conversation on WhatsApp with ${d.person}` },
    ],
  });
  for (const c of seed.cases) out.push(caseAnchor(c, seed));
  return out;
}

// ─── The build ───

export async function buildSampleData(at: Date = SAMPLE_AT): Promise<SampleData> {
  const seed = buildSeed(at);

  // Imported sources: the chat in windows, the mailbox in threads.
  const chat = parse(seed.chat.text);
  const windows = chatWindows(chat, OWNER);
  const chatSources: Source[] = windows.map((w, i) => ({
    id: `chat-${i + 1}`,
    kind: "chat_window",
    label: `WhatsApp chat with ${w.authorLabel ?? "a contact"}, part ${i + 1} of ${windows.length}`,
    occurredAt: w.occurredAt,
    text: w.text,
    conversation: chatConversationKey("sample-chat", w.authorLabel ?? ""),
  }));
  const mailbox = parseMailbox(seed.mailbox.mbox);
  const mailSources: Source[] = mailThreads(mailbox).map((t, i) => ({ id: `mail-${i + 1}`, kind: "mail_thread", label: `Mail thread: ${t.subject}`, occurredAt: t.at, text: t.text, conversation: null }));

  // Booth cards of the seed's Events (not saved as people in the copy): each read as a card.
  const boothCards: { source: Source; facts: RawFact[]; item: IdentitySource }[] = [];
  for (const e of seed.events) {
    e.captures.forEach((c, i) => {
      if (c.savedAsPerson) return;
      const id = `card-${e.key.replace(/_/g, "-")}-${i + 1}`;
      const lines = [c.name, c.title, c.organisation, c.phone, c.email].filter((x): x is string => !!x);
      boothCards.push({
        source: { id, kind: "card", label: `Card of ${c.name}, ${e.name}`, occurredAt: `${e.endsOn}T10:00:00.000Z`, text: lines.join("\n"), conversation: null },
        facts: cardFacts(id, lines),
        item: { id, name: c.name, organisation: c.organisation, email: c.email, phone: c.phone },
      });
    });
  }

  const copy = anchors(seed);
  const imported = [...chatSources, ...mailSources];
  const factsBySource = new Map<string, RawFact[]>(imported.map((s) => [s.id, extractedFacts(s)]));
  const items: IdentitySource[] = [];
  for (const s of imported) items.push(...identityItems(s.id, factsBySource.get(s.id) ?? [], s.conversation));
  for (const b of boothCards) items.push(b.item);
  for (const a of copy) items.push(a.item);
  const state = await createIdentityResolver({ store: createInMemoryIdentityStore() }).resolve(items, CTX);

  // Who holds each identity item, and the sample id of each listed person.
  const ownerOf = new Map<string, IdentityPerson>();
  for (const p of state.people) for (const id of p.sourceItemIds) ownerOf.set(id, p);
  const listed = state.people.filter((p) => !p.mentionOnly);
  const anchorBySlug = new Map(copy.map((a) => [a.slug, a] as const));
  const idOf = new Map<string, string>();
  const used = new Set<string>();
  for (const p of [...listed].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const base = anchorBySlug.has(p.id) ? p.id : slug(p.name ?? p.id);
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    idOf.set(p.id, id);
  }
  const baseSource = (itemId: string): string => (itemId.startsWith("anchor:") ? itemId : itemId.split("~")[0]);

  // Facts, each given to the person it is about: a named person's mention to them, everything else to the source's author.
  const facts: SampleFact[] = [];
  const seenFact = new Set<string>();
  const addFact = (personId: string | null, f: RawFact) => {
    const key = JSON.stringify([personId, f.kind, f.value.toLowerCase(), f.quote]);
    if (seenFact.has(key)) return;
    seenFact.add(key);
    facts.push({ id: `f${facts.length + 1}`, personId, kind: f.kind, value: f.value, quote: f.quote, sourceId: f.sourceId, region: f.region, confidence: f.confidence });
  };
  const listedId = (p: IdentityPerson | undefined): string | null => (p && !p.mentionOnly ? (idOf.get(p.id) ?? null) : null);
  for (const a of copy) for (const f of a.facts) addFact(a.slug, f);
  for (const b of boothCards) for (const f of b.facts) addFact(listedId(ownerOf.get(b.item.id)), f);
  for (const s of imported) {
    for (const f of factsBySource.get(s.id) ?? []) {
      const mention = f.kind === "person" ? ownerOf.get(mentionItemId(s.id, f.value)) : undefined;
      addFact(listedId(mention ?? ownerOf.get(s.id)), f);
    }
  }

  // Receipts: the seeded ones, then one per import for each active person who owns an imported source on that channel.
  const sourceById = new Map<string, Source>([...imported, ...boothCards.map((b) => b.source), ...copy.flatMap((a) => a.sources)].map((s) => [s.id, s] as const));
  const people: SamplePerson[] = [];
  for (const p of listed) {
    const id = idOf.get(p.id) ?? p.id;
    const anchor = anchorBySlug.get(p.id);
    const own = p.sourceItemIds.filter((i) => !i.includes("~") || ownerOf.get(i) === p);
    const sourceIds = [...new Set(own.flatMap((i) => (i.startsWith("anchor:") ? (anchor?.sources.map((s) => s.id) ?? []) : [baseSource(i)])))].sort();
    const kinds = KIND_ORDER.filter((k) => sourceIds.some((s) => sourceById.get(s)?.kind === k));
    const ownsItem = (kind: SampleSourceKind) => p.sourceItemIds.some((i) => !i.includes("~") && sourceById.get(i)?.kind === kind);
    const blocked = anchor?.consent === "withdrawn" || anchor?.consent === "minor";
    const receipts = [...(anchor?.seededReceipts ?? [])];
    if (!blocked && ownsItem("mail_thread") && p.emails.length > 0) receipts.push({ channel: "email", basis: "Earlier conversation on email, from the imported mailbox" });
    if (!blocked && ownsItem("chat_window") && p.phones.length > 0) receipts.push({ channel: "whatsapp", basis: "Earlier conversation on WhatsApp, from the imported chat" });
    const consent: SampleConsent = anchor?.consent === "withdrawn" ? "withdrawn" : anchor?.consent === "minor" ? "minor" : receipts.length > 0 ? "active" : "none";
    const basis =
      consent === "withdrawn"
        ? "Withdrew everything. Nothing may be drafted."
        : consent === "minor"
          ? "Under 18. A guardian's consent is pending, so nothing is recorded."
          : consent === "none"
            ? "No basis yet: a card says nothing about consent to messages."
            : receipts.map((r) => r.basis).join(". ");
    people.push({
      id,
      name: p.name ?? "Unnamed contact",
      organisation: p.organisation,
      consent,
      basis,
      activeReceipts: consent === "active" ? receipts.length : 0,
      sourceIds,
      sourceKinds: kinds,
      factCount: facts.filter((f) => f.personId === id).length,
    });
  }
  people.sort((a, b) => a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id, "en"));

  // The stalled deal and the pipeline funnel.
  const d = seed.stalledDeal;
  const opp: Opportunity = {
    id: "stalled",
    personId: slug(d.person),
    status: "open",
    stage: d.stage,
    lastInteractionAt: d.lastInteractionAt,
    lastMessageFrom: d.lastMessageFrom,
    lastMessageClearNo: false,
    messageCount: d.messageCount,
    meetingCount: d.meetingCount,
    valueQuoted: d.valueQuoted,
    recent: [],
  };
  const revival = score(opp, d.stallReason, at);
  const deals: { id: string; personId: string; stage: DealStage; lastActivityAt: string | null }[] = [{ id: opp.id, personId: opp.personId, stage: d.stage, lastActivityAt: d.lastInteractionAt }];
  for (const c of seed.cases) {
    if (!c.deal) continue;
    const last = [...c.history.map((h) => h.at), ...(c.capture ? [c.capture.capturedAt] : [])].sort().at(-1) ?? null;
    deals.push({ id: c.key, personId: slug(c.person.name), stage: c.deal.stage, lastActivityAt: last });
  }
  const open: Opportunity[] = deals
    .filter((x) => x.stage !== "won" && x.stage !== "lost" && x.lastActivityAt !== null)
    .map((x) => ({ ...opp, id: x.id, personId: x.personId, stage: x.stage as Opportunity["stage"], lastInteractionAt: x.lastActivityAt as string }));
  const stalled = new Set(detectStalled(open, CTX, STALL_WINDOW_DAYS, () => at).map((o) => o.id));
  const funnel: SampleFunnelStage[] = FUNNEL_STAGES.map((stage) => ({
    stage,
    label: FUNNEL_LABELS[stage],
    count: stage === "all" ? new Set(deals.map((x) => x.personId)).size : deals.filter((x) => columnOf(x.stage, stalled.has(x.id)) === stage).length,
  }));

  // Venn counts (CR1-R26): memory, evidence, consent and the two nodes.
  const withEvidence = (p: SamplePerson) => p.factCount > 0;
  const venn: VennCounts = {
    memory: people.length,
    evidence: facts.filter((f) => f.personId !== null).length,
    consent: people.reduce((n, p) => n + p.activeReceipts, 0),
    withdrawn: people.filter((p) => p.consent === "withdrawn").length,
    minors: people.filter((p) => p.consent === "minor").length,
    gate: people.filter((p) => withEvidence(p) && p.consent === "none").length,
    core: people.filter((p) => withEvidence(p) && p.consent === "active").length,
    sample: true,
  };

  // The mailbox's skipped noise, by sender.
  const bySender = new Map<string, { reason: string; count: number }>();
  for (const s of mailbox.skipped) {
    const sender = s.from ?? "Unknown sender";
    const row = bySender.get(sender) ?? { reason: SKIP_REASON_TEXT[s.reason], count: 0 };
    row.count++;
    bySender.set(sender, row);
  }
  const skippedSenders = [...bySender].map(([sender, r]) => ({ sender, reason: r.reason, count: r.count })).sort((a, b) => b.count - a.count || a.sender.localeCompare(b.sender, "en"));

  const sources: SampleSource[] = [...sourceById.values()]
    .map(({ id, kind, label, occurredAt }) => ({ id, kind, label, occurredAt }))
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.id.localeCompare(b.id, "en", { numeric: true }));

  const stalledDeal = {
    personId: slug(d.person),
    person: d.person,
    organisation: d.organisation,
    stage: d.stage,
    stallReason: d.stallReason,
    valueQuoted: d.valueQuoted,
    valueText: rupees(d.valueQuoted),
    lastInteractionAt: d.lastInteractionAt,
    daysQuiet: daysBetween(d.lastInteractionAt, at),
    score: revival.score,
    factors: revival.factors.map((f) => ({ name: f.name, points: f.points, max: f.max })),
    summary: d.summary,
  };

  return {
    version: 1,
    builtAt: at.toISOString(),
    workspaceName: seed.workspaceName,
    people,
    facts,
    sources,
    stalledDeal,
    venn,
    funnel,
    mailbox: { mails: seed.mailbox.mailCount, kept: mailbox.kept.length, skipped: mailbox.skipped.length, threads: mailSources.length, skippedSenders },
    curtain: curtainSample(seed, people, facts, sourceById, mailbox.skipped.length, skippedSenders),
    presets: PRESETS,
  };
}

/** The X-ray curtain's person: the raw chat lines that join her, her card, the skipped noise, and the card the stitch makes. */
function curtainSample(seed: Seed, people: SamplePerson[], facts: SampleFact[], sources: Map<string, Source>, skippedCount: number, skipped: { sender: string; reason: string }[]): CurtainSample {
  const person = people.find((p) => p.name === CURTAIN_PERSON);
  if (!person) throw new Error(`the sample has no ${CURTAIN_PERSON}`);
  // The export lines as written ("dd/mm/yyyy, hh:mm - Name: text"), ending at the one that names her.
  const lines = seed.chat.text.split("\n").filter(Boolean);
  const at = lines.findIndex((l) => l.includes(CURTAIN_PERSON));
  const rawChat = lines
    .slice(Math.max(0, at - CURTAIN_CHAT_LINES + 1), at + 1)
    .map((l) => /^(.+?) - ([^:]+): (.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ at: m[1], author: m[2], text: m[3] }));
  const card = person.sourceIds.map((id) => sources.get(id)).find((s) => s?.kind === "card");
  const mine = facts.filter((f) => f.personId === person.id);
  const price = mine.find((f) => f.kind === "price") ?? null;
  const promise = mine.find((f) => f.kind === "promise") ?? null;
  return {
    rawChat,
    rawCard: card ? card.text.split("\n") : [],
    skippedNoise: skipped.slice(0, CURTAIN_NOISE_SENDERS).map((s) => ({ sender: s.sender, reason: s.reason })),
    skippedCount,
    person: { name: person.name, organisation: person.organisation ?? "", stalledDays: null, score: null },
    quotedPrice: price ? { text: price.value, quote: price.quote } : null,
    promise: promise ? { text: promise.value, quote: promise.quote } : null,
    basis: person.basis,
    stitchHref: demoStartHref("stitch"),
    reviveHref: demoStartHref("/revival"),
    simulated: true,
  };
}

/** The file as written: two-space JSON with a final newline. */
export const renderSampleData = (data: SampleData): string => `${JSON.stringify(data, null, 2)}\n`;

if (isMain(import.meta.url)) {
  const text = renderSampleData(await buildSampleData());
  if (process.argv.includes("--check")) {
    let current = "";
    try {
      current = readFileSync(SAMPLE_PATH, "utf8");
    } catch {
      current = "";
    }
    if (current !== text) {
      console.error("generated/sample-data.json is out of date: run `node --experimental-strip-types scripts/build-sample.ts`.");
      process.exit(1);
    }
  } else {
    mkdirSync(dirname(SAMPLE_PATH), { recursive: true });
    writeFileSync(SAMPLE_PATH, text);
    console.log(`Wrote ${SAMPLE_PATH}`);
  }
}
