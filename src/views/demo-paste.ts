// Paste and stitch on /demo (CR-02 W2-K5; CR2-R26.3, WIN-02). Pure: no I/O, no React.
// The demo page offers a paste box filled with a short Hinglish WhatsApp chat from the sample business: Priya Nair of Nair
// Books, whose card the owner copy already holds from the Pune Book Fair, writes with her number. The paste goes through
// importSnippet (ZG's contract, the normal import pipeline); once the import is done, the page shows the sources joining one
// person (her card and the pasted chat) and offers "Draft a reply", which makes a waiting draft through composeDraft (origin
// demo, the Consent_Gate decides). The board is SVG with CSS animations (styles/pages/demo.css); at the off motion level the
// animations are switched off by styles/motion.css and the end state is what renders. Names and numbers are invented: the
// +91 99999 0xxxx range only (seed/whatsapp.ts PRIYA_PHONE).
import { HUB, initials, veins } from "./stitch-geometry.ts";
import { SNIPPET_REFUSALS, isSnippetRefusalCode } from "../modules/imports/snippet.ts";

/** The number Priya Nair's card carries in every owner copy (seed/whatsapp.ts PRIYA_PHONE). */
export const DEMO_PASTE_PHONE = "+91 99999 01010";
export const DEMO_PASTE_PERSON = "Priya Nair";

const pad = (n: number): string => String(n).padStart(2, "0");

/**
 * The sample chat, as WhatsApp's "Export chat" writes lines ("dd/mm/yyyy, hh:mm - Name: text"), dated the day before `at`
 * (the copy's Clock), so it reads as yesterday's chat whatever the date.
 */
export function demoPasteSample(at: Date): string {
  const d = new Date(at.getTime() - 86_400_000);
  const day = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  return [
    `${day}, 10:02 - ${DEMO_PASTE_PERSON}: Namaste Anil ji, Pune Book Fair mein aapke stall pe mile the.`,
    `${day}, 10:03 - ${DEMO_PASTE_PERSON}: Chart paper ka rate bhej dijiye, school orders ke liye chahiye.`,
    `${day}, 10:04 - ${DEMO_PASTE_PERSON}: Mera WhatsApp number ${DEMO_PASTE_PHONE} hai.`,
    `${day}, 10:10 - You: Ji Priya ji, aaj shaam tak rate list bhejta hoon.`,
  ].join("\n");
}

/** The reply "Draft a reply" makes. No number in it, so the number check has nothing to ground. */
export const DEMO_PASTE_REPLY = "Namaste Priya ji, thank you for your message. I will send the chart paper rate list this evening.";

export const PASTE_REFRESH_SECONDS = 3;

/**
 * The `next` a visitor's "Start a demo copy to paste" posts, so the new owner copy opens back on the paste box. It needs Z0
 * to add "/demo#paste" to DEMO_NEXT_PATHS (src/views/demo-next.ts); until then the sign-in ignores it and opens Today.
 */
export const DEMO_PASTE_NEXT = "/demo#paste";

/** What /demo knows about the visitor, for the paste box. */
export type PasteViewer = "visitor" | "copy" | "member";

/** Fixed words for the codes the paste route sends back; the pipeline's own refusals keep ZG's words. */
export const DEMO_PASTE_ERRORS: Record<string, string> = {
  not_demo: "Paste and stitch on this page runs only in a demo copy. Nothing was imported.",
  paste_unavailable: "The chat could not be imported just now. Nothing was imported. Try again.",
  not_found: "That pasted chat is not in this demo copy. Paste the sample again.",
  not_ready: "The chat is still being read. Wait for the sources to join, then draft the reply.",
  draft_blocked: "No draft was made: the consent check found no agreement for a message on WhatsApp or email.",
  draft_failed: "The draft could not be made just now. Nothing was changed. Try again.",
};

export function pasteErrorText(code: string | undefined | null): string | null {
  if (!code) return null;
  if (isSnippetRefusalCode(code)) return SNIPPET_REFUSALS[code];
  if (code.startsWith("limit_")) return "This demo copy has reached a plan limit for imports. Nothing was imported.";
  return Object.hasOwn(DEMO_PASTE_ERRORS, code) ? (DEMO_PASTE_ERRORS[code] ?? null) : null;
}

export interface PasteBoxView {
  heading: string;
  sentence: string;
  /** Where the form posts, and its button: the paste route in a copy, the owner sign-in for a visitor, nothing for a member. */
  form: { action: "/api/demo/paste" | "/api/auth/demo"; button: string } | null;
  /** For a member of a real workspace: where pasting works for them. */
  elsewhere: { label: string; href: string } | null;
  sample: string;
}

export function pasteBoxView(viewer: PasteViewer, at: Date): PasteBoxView {
  const sample = demoPasteSample(at);
  const heading = "Paste a chat and watch it stitch";
  if (viewer === "copy") {
    return { heading, sentence: "Paste a few WhatsApp lines. The import reads them like an export, joins them to the person they are from, and you can draft a reply.", form: { action: "/api/demo/paste", button: "Paste and stitch" }, elsewhere: null, sample };
  }
  if (viewer === "member") {
    return {
      heading,
      sentence: "Paste and stitch on this page runs only in a demo copy, so nothing lands in your own workspace. To paste a chat into your workspace, use Paste a chat on Imports.",
      form: null,
      elsewhere: { label: "Paste a chat on Imports", href: "/imports/new" },
      sample,
    };
  }
  return { heading, sentence: "This sample chat is from Priya Nair, whose card the sample business already holds. Start an owner demo copy to paste it and see the two join.", form: { action: "/api/auth/demo", button: "Start a demo copy to paste" }, elsewhere: null, sample };
}

// ---------- the stitch board after a paste ----------

export type PasteSourceKind = "card" | "whatsapp" | "mail" | "booth_receipt";

export interface PasteResultData {
  importId: string;
  /** imports.status: processing, needs_answer, done, failed. */
  status: string;
  /** The person the import joined (the first active one), or null. */
  person: { id: string; name: string } | null;
  /** That person's sources as the Stitch_Board lists them (kind and label). */
  sources: { id: string; kind: PasteSourceKind; label: string }[];
  /** Their newest open draft, or null. */
  draft: { channel: string; status: string } | null;
}

export type PasteStage = "reading" | "question" | "stopped" | "nobody" | "joined" | "drafted";

export interface PasteBoardView {
  importId: string;
  stage: PasteStage;
  sentence: string;
  /** Refresh the page while the import is read, every `refreshSeconds`. */
  refresh: boolean;
  refreshSeconds: number;
  importHref: string;
  person: { name: string; initials: string; href: string } | null;
  sources: { key: string; kind: PasteSourceKind; label: string; vein: { y: number; d: string } }[];
  draft: { label: string; href: string } | null;
  /** "Draft a reply" is offered once joined and before a draft exists. */
  canDraft: boolean;
  hub: { cx: number; cy: number; r: number };
  /** The path from the person to the draft card. */
  axon: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", email: "Email" };
const DRAFT_STATE: Record<string, string> = { waiting: "waiting for your approval", approved: "approved, ready to hand over" };
const clip = (s: string, n = 60): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
const sourceWord = (n: number): string => (n === 1 ? "1 source" : `${n} sources`);

export const PASTE_AXON = `M ${HUB.cx + HUB.r},${HUB.cy} C 300,${HUB.cy} 330,${HUB.cy} 372,${HUB.cy}`;

/** The board for `/demo?pasted=<import id>`, from the import's state, the person it joined and their sources and draft. */
export function pasteBoardView(d: PasteResultData): PasteBoardView {
  const importHref = `/imports/${encodeURIComponent(d.importId)}`;
  const base = { importId: d.importId, importHref, refreshSeconds: PASTE_REFRESH_SECONDS, person: null, sources: [], draft: null, canDraft: false, hub: { ...HUB }, axon: PASTE_AXON };
  if (d.status === "processing") return { ...base, stage: "reading", refresh: true, sentence: `Reading the pasted chat. This page checks again every ${PASTE_REFRESH_SECONDS} seconds.` };
  if (d.status === "needs_answer") return { ...base, stage: "question", refresh: false, sentence: "The import needs one answer before it can read the chat. Open the import to answer it." };
  if (d.status !== "done") return { ...base, stage: "stopped", refresh: false, sentence: "The import stopped before it joined anyone. Open the import to see why." };
  if (!d.person) return { ...base, stage: "nobody", refresh: false, sentence: "The chat was read, but nobody was joined yet. Facts that need a person to decide wait in the Review queue." };
  const name = clip(d.person.name.trim() || "Someone in your people list");
  const shown = d.sources.slice(0, 4);
  const vs = veins(shown.length);
  const sources = shown.map((s, i) => ({ key: s.id, kind: s.kind, label: clip(s.label, 80), vein: vs[i] ?? { y: HUB.cy, d: "" } }));
  const person = { name, initials: initials(name), href: UUID.test(d.person.id) ? `/people/${d.person.id}` : importHref };
  const joined = `The pasted chat joined ${name}: ${sourceWord(d.sources.length)}, one person.`;
  if (d.draft) {
    const draft = { label: `${CHANNEL[d.draft.channel] ?? "A"} draft, ${DRAFT_STATE[d.draft.status] ?? "open"}`, href: "/approvals" };
    return { ...base, stage: "drafted", refresh: false, person, sources, draft, sentence: `${joined} A draft reply is ${DRAFT_STATE[d.draft.status] ?? "open"} on the Approval desk. Nothing is sent until you hand it over.` };
  }
  return { ...base, stage: "joined", refresh: false, person, sources, canDraft: true, sentence: `${joined} Draft a reply to see it wait on the Approval desk.` };
}

/** `?pasted=` must be an import id; anything else is ignored. */
export const parsePastedId = (v: unknown): string | null => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : null);
