// View-models for /pipeline, /people and /people/[id] (task 23.3, AC-R9.1, AC-R9.3, AC-R46.5, AC-R46.6, AC-R35.1). Pure: no I/O, no React.
// UNVERIFIED under Next.js. The next action comes from the Next_Action_Engine, so these pages never disagree with Today.
import { nextAction, type NextAction, type NextActionFacts } from "../modules/next-action/index.ts";
import { STAGES, type Stage } from "../modules/revival/index.ts";
import { STAGE_LABELS } from "../modules/pipeline/board.ts";
import { searchPeople, type SearchablePerson } from "../modules/people/search.ts";
import { now, type WorkspaceContext } from "../platform/clock/index.ts";
import type { PageState } from "./imports.ts";
import type { BadgeKind } from "../../components/shell-model.ts";

export interface PersonRecord {
  personId: string;
  name: string;
  organisation: string | null;
  status: "active" | "withdrawn" | "erased";
  /** Stage of the Person's open Opportunity, or null. */
  stage: Stage | null;
  /** ISO time of the last interaction, or null. */
  lastInteractionAt: string | null;
  facts: NextActionFacts;
}

/** The board's stage words (CR2-R10.1): People and Pipeline read the one map in src/modules/pipeline/board.ts. */
export { STAGE_LABELS };
export const NO_DEAL_LABEL = "No open deal";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The next action's short label, shared with the pipeline board's deal cards (src/views/pipeline-board.ts). */
export const ACTION_LABELS: Record<NextAction["kind"], string> = { no_contact: "Do not contact", review: "Ask first", follow_up: "Follow up", revive: "Revive", nurture: "Nothing due" };

export interface PersonCardView {
  personId: string;
  /** Null for a Person who withdrew or was erased: only the status is shown (AC-R12.4a). */
  href: string | null;
  name: string;
  organisation: string | null;
  stageLabel: string;
  lastInteraction: string;
  /** `simulated`: the reason rests on a value a Simulator made (a promise or the stall reason), shown with *Simulated* (CR1-R14.2). */
  nextAction: { label: string; reason: string; due: string | null; simulated: boolean };
  consent: string;
  /** The StatusBadge for the consent status; its word is `consent` (CR1-R12.1). */
  consentBadge: BadgeKind;
}

export function consentBadge(f: NextActionFacts): BadgeKind {
  if (f.status === "erased") return "details_erased";
  if (f.status === "withdrawn") return "withdrew";
  return f.hasFollowUpBasis ? "agreed_follow_ups" : "no_basis_yet";
}

export function consentLabel(f: NextActionFacts): string {
  if (f.status === "erased") return "Details erased";
  if (f.status === "withdrawn") return "Withdrew";
  return f.hasFollowUpBasis ? "Agreed to follow-ups" : "No basis to contact yet";
}

const day = (iso: string | null): string => (iso && !Number.isNaN(new Date(iso).getTime()) ? iso.slice(0, 10) : "");

export function personCard(p: PersonRecord, at: Date): PersonCardView {
  const a = nextAction(p.facts, at);
  const gone = p.status !== "active";
  return {
    personId: p.personId,
    href: gone || !UUID.test(p.personId) ? null : `/people/${p.personId}`,
    name: gone ? (p.status === "erased" ? "A person whose details were erased" : "A person who withdrew") : p.name,
    organisation: gone ? null : p.organisation,
    stageLabel: p.stage ? STAGE_LABELS[p.stage] : NO_DEAL_LABEL,
    lastInteraction: gone ? "" : day(p.lastInteractionAt) || "No contact recorded",
    nextAction: { label: ACTION_LABELS[a.kind], reason: a.reason, due: a.dueAt ? day(a.dueAt) : null, simulated: a.simulated },
    consent: consentLabel(p.facts),
    consentBadge: consentBadge(p.facts),
  };
}

export interface PipelineColumnView {
  stage: Stage | "none";
  label: string;
  cards: PersonCardView[];
}

export interface PipelinePageView {
  state: PageState;
  sentence: string;
  columns: PipelineColumnView[];
  action: { label: string; href: string } | null;
}

export type PeopleLoad = { ok: true; people: PersonRecord[]; ctx: WorkspaceContext } | { ok: false };

export function pipelineSentence(n: number): string {
  return n === 0 ? "You have no people yet" : `${n} ${n === 1 ? "person" : "people"} in your pipeline`;
}

export function pipelinePageView(load: PeopleLoad, system?: () => Date): PipelinePageView {
  if (!load.ok) return { state: "error", sentence: "Your pipeline could not be loaded", columns: [], action: { label: "Try again", href: "/pipeline" } };
  if (load.people.length === 0) return { state: "empty", sentence: pipelineSentence(0), columns: [], action: { label: "Add your first import", href: "/imports/new" } };
  const at = now(load.ctx, system);
  const columns: PipelineColumnView[] = [...STAGES.map((s) => ({ stage: s as Stage | "none", label: STAGE_LABELS[s], cards: [] as PersonCardView[] })), { stage: "none", label: NO_DEAL_LABEL, cards: [] }];
  for (const p of load.people) {
    const col = columns.find((c) => c.stage === (p.stage ?? "none"))!;
    col.cards.push(personCard(p, at));
  }
  for (const c of columns) c.cards.sort((a, b) => a.name.localeCompare(b.name) || a.personId.localeCompare(b.personId));
  return { state: "ready", sentence: pipelineSentence(load.people.length), columns, action: null };
}

export interface PeoplePageView {
  state: PageState;
  sentence: string;
  query: string;
  cards: PersonCardView[];
  /** Search hits that are a status only (withdrawn or erased), shown without any detail. */
  statusOnly: string[];
  action: { label: string; href: string } | null;
  /** The empty state's second way in (CR2-R20.5): add a person by hand with the quick lead. */
  addPerson: { label: string; href: string } | null;
}

/** "Add a person" in the empty states of People, Pipeline and Review (CR2-R20.5): the quick lead, /people/new without script. */
export const ADD_PERSON = { label: "Add a person", href: "/people/new" } as const;

export async function peoplePageView(load: PeopleLoad, query: string, system?: () => Date): Promise<PeoplePageView> {
  const q = query.trim();
  if (!load.ok) return { state: "error", sentence: "Your people could not be loaded", query: q, cards: [], statusOnly: [], action: { label: "Try again", href: "/people" }, addPerson: null };
  if (load.people.length === 0)
    return { state: "empty", sentence: pipelineSentence(0), query: q, cards: [], statusOnly: [], action: { label: "Add your first import", href: "/imports/new" }, addPerson: { ...ADD_PERSON } };
  const at = now(load.ctx, system);
  if (q === "") {
    const cards = load.people.map((p) => personCard(p, at)).sort((a, b) => a.name.localeCompare(b.name) || a.personId.localeCompare(b.personId));
    return { state: "ready", sentence: pipelineSentence(cards.length), query: q, cards, statusOnly: [], action: null, addPerson: null };
  }
  const searchable: SearchablePerson[] = load.people.map((p) => ({ personId: p.personId, status: p.status, name: p.name, organisation: p.organisation, events: [], tags: [] }));
  // searchPeople already hides everything but the status of a withdrawn or erased Person.
  const hits = await searchPeople({ people: async () => searchable }, load.ctx.workspaceId, q);
  const byId = new Map(load.people.map((p) => [p.personId, p]));
  const cards = hits.flatMap((h) => (h.status === "active" ? [personCard(byId.get(h.personId)!, at)] : []));
  const statusOnly = hits.flatMap((h) => (h.status === "active" ? [] : [h.status === "erased" ? "A person whose details were erased" : "A person who withdrew"]));
  const n = cards.length + statusOnly.length;
  return { state: n === 0 ? "empty" : "ready", sentence: n === 0 ? "No one matches that search" : `${n} ${n === 1 ? "match" : "matches"}`, query: q, cards, statusOnly, action: n === 0 ? { label: "See everyone", href: "/people" } : null, addPerson: n === 0 ? { ...ADD_PERSON } : null };
}

// ---- /people/[id]: the whole Timeline across sources, each item with its Evidence (AC-R9.3, AC-R46.5) ----

export interface TimelineRecord {
  id: string;
  /** ISO time. */
  occurredAt: string;
  channel: string;
  direction: string;
  summary: string | null;
  /** Where it came from, such as the kind of Source_Item and who wrote it. */
  sourceKind: string | null;
  sourceAuthor: string | null;
  /** A short quote from the Source_Item. */
  quote: string | null;
}

export interface TimelineItemView {
  id: string;
  date: string;
  title: string;
  summary: string;
  /** The Evidence behind the line: where it came from and the words. */
  evidence: { source: string; quote: string | null } | null;
}

export interface PersonDetailView {
  state: "ready" | "missing" | "error" | "gone";
  card: PersonCardView | null;
  sentence: string;
  timeline: TimelineItemView[];
  action: { label: string; href: string } | null;
}

const CHANNEL_LABELS: Record<string, string> = { whatsapp: "WhatsApp", email: "Email", meeting: "Meeting", card: "Business card", event: "Event", call: "Call", capture: "Event capture", manual: "Note" };
// mail_thread and chat_window are the kinds the importers store (src/modules/imports/conversation.ts MAIL_KIND, CHAT_KIND).
const SOURCE_LABELS: Record<string, string> = { mail_thread: "Mail thread", chat_window: "WhatsApp chat", whatsapp_message: "WhatsApp chat", whatsapp: "WhatsApp chat", email: "Mail thread", mbox: "Mail thread", card: "Business card", capture: "Event capture", image: "Photo", outcome_reply: "Reply you pasted" };
const MAX_TIMELINE = 200;
const clip = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}...` : t;
};

export function timelineItem(t: TimelineRecord): TimelineItemView {
  const channel = CHANNEL_LABELS[t.channel] ?? "Contact";
  // "mention": they were named in someone else's message (src/modules/imports/conversation.ts mentionRows).
  // "note": typed by a member with a quick lead (CR-02 W2-C4, src/modules/people/manual-pg.ts MANUAL_NOTE).
  const dir = t.direction === "inbound" ? "from them" : t.direction === "outbound" ? "from you" : t.direction === "mention" ? "named in a message" : t.direction === "note" ? "added by hand" : "";
  const source = t.sourceKind ? (SOURCE_LABELS[t.sourceKind] ?? "Imported item") : null;
  return {
    id: t.id,
    date: day(t.occurredAt),
    title: dir ? `${channel}, ${dir}` : channel,
    summary: t.summary ? clip(t.summary, 500) : "No summary was kept",
    evidence: source ? { source: t.sourceAuthor ? `${source}, ${clip(t.sourceAuthor, 80)}` : source, quote: t.quote ? clip(t.quote, 300) : null } : null,
  };
}

export function personDetailView(load: { ok: true; person: PersonRecord | null; timeline: TimelineRecord[]; ctx: WorkspaceContext } | { ok: false }, system?: () => Date): PersonDetailView {
  const back = { label: "Back to your people", href: "/people" };
  if (!load.ok) return { state: "error", card: null, sentence: "This person could not be loaded", timeline: [], action: { label: "Try again", href: "/people" } };
  if (!load.person) return { state: "missing", card: null, sentence: "That person could not be found", timeline: [], action: back };
  // A person who withdrew or was erased shows the status alone: no name, Timeline or details (AC-R12.4a).
  const card = personCard(load.person, now(load.ctx, system));
  if (load.person.status !== "active") return { state: "gone", card, sentence: card.name, timeline: [], action: back };
  const timeline = [...load.timeline].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id)).slice(0, MAX_TIMELINE).map(timelineItem);
  return { state: "ready", card, sentence: timeline.length === 0 ? "Nothing has been recorded with this person yet" : `${timeline.length} ${timeline.length === 1 ? "item" : "items"} across your sources`, timeline, action: back };
}

// ---- /people/[id]: the person's actions (CR-02 W2-C5; CR2-R20.4) ----

export interface PersonActionLink {
  label: string;
  href: string;
}

/**
 * The jump links under the person's name, in the order of the page: Draft message (zone ZB's composer, #draft-composer), Add
 * reminder (zone ZD's form, #add-reminder), Edit deal value when an open deal exists (#deal-value), and Draft admissions
 * update for a guardian-confirmed minor (zone ZF's component, #admissions-update) once it is mounted.
 */
export function personActionLinks(o: { deal: boolean; admissions: boolean }): PersonActionLink[] {
  const out: PersonActionLink[] = [
    { label: "Draft message", href: "#draft-composer" },
    { label: "Add reminder", href: "#add-reminder" },
  ];
  if (o.deal) out.push({ label: "Edit deal value", href: "#deal-value" });
  if (o.admissions) out.push({ label: "Draft admissions update", href: "#admissions-update" });
  return out;
}
