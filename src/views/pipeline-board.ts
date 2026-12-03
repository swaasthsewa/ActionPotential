// View-model for the /pipeline board (CR-01 tasks 22.1 and 22.2: CR1-R30.1 to CR1-R30.4, CR1-R31.2, CR1-R31.3, CR1-R31.5,
// CR1-R37.2; page spec D2 "Value flow funnel", "Search and filter chips" and "Kanban board"; OD-P = A, OD-R = A, OD-U).
// Pure: no I/O, no React. The reads are in pipeline-board-store.ts; the columns and the stage rule are board.ts.
//
// Filters work without script: the funnel stage, the chip and the search are plain GET values (`?stage=&chip=&q=`), so the
// page renders the filtered board on the server and every link or form keeps the other two filters. The board and the funnel
// counts are computed from the card views, after the protected-person rule, so a filter can never reveal a detail the card
// does not show (a hidden card matches no search and no chip it does not display).
import {
  BOARD_COLUMNS,
  buildBoard,
  COLUMN_LABELS,
  moveTargets,
  MOVE_REFUSALS,
  stageBadge,
  stageForColumn,
  STAGE_LABELS,
  type BoardColumnId,
  type DealStage,
} from "../modules/pipeline/board.ts";
import { nextAction, type NextActionFacts } from "../modules/next-action/index.ts";
import { now, type WorkspaceContext } from "../platform/clock/index.ts";
import type { Role } from "../platform/auth/roles.ts";
import type { BadgeKind, PillTint } from "../../components/shell-model.ts";
import { formatInr, rupeeAmountsIn } from "./money.ts";
import { quoteBacksValue, type PriceEvidence } from "./today.ts";
import { moveErrorMessage, movedNotice } from "./stage-move.ts";
import { ACTION_LABELS, ADD_PERSON } from "./people.ts";
import { GUARDIAN_STATUS_WORDS, type GuardianStatus } from "../modules/guardian/index.ts";

// ---- Filters (CR1-R30.2, CR1-R30.3) ----

/** The funnel's six buttons, left to right: everyone, then one per board column except Lost. */
export const FUNNEL_STAGES = ["all", "captured", "talked", "quoted", "quiet", "won"] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];
/** Each funnel button names its column with the board's own words (CR2-R10.1). */
export const FUNNEL_LABELS: Record<FunnelStage, string> = {
  all: "All people",
  captured: COLUMN_LABELS.captured,
  talked: COLUMN_LABELS.talked,
  quoted: COLUMN_LABELS.quoted,
  quiet: COLUMN_LABELS.quiet,
  won: COLUMN_LABELS.won,
};

/** The single-choice chips. `show_lost` is everyone plus the Lost column (OD-R = A). */
export const BOARD_CHIPS = ["all", "consent_valid", "hot_expo", "owes_reply", "minor", "show_lost"] as const;
export type BoardChip = (typeof BOARD_CHIPS)[number];
export const CHIP_LABELS: Record<BoardChip, string> = {
  all: "All contacts",
  consent_valid: "Consent valid",
  hot_expo: "Hot at Expo",
  owes_reply: "You owe a reply",
  minor: "Minor protected",
  show_lost: "Show lost",
};

export const SEARCH_LABEL = "Search by name, organisation, event, tag or price";
export const MAX_SEARCH_CHARS = 200;

export interface BoardFilters {
  stage: FunnelStage;
  chip: BoardChip;
  /** The search text, trimmed, at most MAX_SEARCH_CHARS characters. "" for no search. */
  q: string;
}

export const DEFAULT_FILTERS: BoardFilters = { stage: "all", chip: "all", q: "" };

type QueryValue = string | string[] | undefined;
const first = (v: QueryValue): string | undefined => (Array.isArray(v) ? v[0] : v);
const oneOf = <T extends string>(list: readonly T[], v: string | undefined, fallback: T): T => (v !== undefined && (list as readonly string[]).includes(v) ? (v as T) : fallback);

/** The filters from the page's query. Unknown values fall back to the defaults, so a bad link shows the whole board. */
export function parseBoardFilters(sp: Record<string, QueryValue>): BoardFilters {
  const q = (first(sp.q) ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_SEARCH_CHARS).trim();
  return { stage: oneOf(FUNNEL_STAGES, first(sp.stage), "all"), chip: oneOf(BOARD_CHIPS, first(sp.chip), "all"), q };
}

/** The query that keeps the filters, defaults left out: "" or "?stage=quoted&chip=hot_expo&q=Lotus". */
export function boardQuery(f: BoardFilters): string {
  const p = new URLSearchParams();
  if (f.stage !== "all") p.set("stage", f.stage);
  if (f.chip !== "all") p.set("chip", f.chip);
  if (f.q !== "") p.set("q", f.q);
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const boardHref = (f: BoardFilters): string => `/pipeline${boardQuery(f)}`;

/** The hidden fields a GET form carries so that submitting it changes only its own filter. Defaults are left out. */
export function hiddenFields(f: BoardFilters, own: keyof BoardFilters): { name: keyof BoardFilters; value: string }[] {
  const out: { name: keyof BoardFilters; value: string }[] = [];
  if (own !== "stage" && f.stage !== "all") out.push({ name: "stage", value: f.stage });
  if (own !== "chip" && f.chip !== "all") out.push({ name: "chip", value: f.chip });
  if (own !== "q" && f.q !== "") out.push({ name: "q", value: f.q });
  return out;
}

// ---- Protected people (CR1-R37.2, OD-P = A) ----

export type ProtectedReason = "erased" | "withdrawn" | "minor";
export const PROTECTED_REASONS: Record<ProtectedReason, string> = {
  erased: "Their details were erased, so nothing about them is shown.",
  withdrawn: "They withdrew their consent, so nobody may contact them.",
  minor: "They are marked as a minor, so a guardian must agree before anyone contacts them.",
};
export const PROTECTED_TITLE = "Protected contact";

export interface BoardViewer {
  role: Role;
  /** The workspace is a live Demo_Copy (sample data). */
  demo: boolean;
}

export interface ProtectedDisplay {
  /** Why the person is protected, or null for someone who is not. */
  reason: ProtectedReason | null;
  /** False: the card shows only "Protected contact" with the reason, and no name or other detail. */
  showName: boolean;
}

/**
 * OD-P = A. Withdrawn people and minors are named, with the reason, in a Demo_Copy; in a real workspace their card shows only
 * "Protected contact" and the reason, except to the owner. An erased person is never named (their details are gone).
 */
export function protectedDisplay(p: { status: "active" | "withdrawn" | "erased"; minor: boolean }, viewer: BoardViewer): ProtectedDisplay {
  const reason: ProtectedReason | null = p.status === "erased" ? "erased" : p.status === "withdrawn" ? "withdrawn" : p.minor ? "minor" : null;
  if (reason === null) return { reason, showName: true };
  if (reason === "erased") return { reason, showName: false };
  return { reason, showName: viewer.demo || viewer.role === "owner" };
}

/** The consent badge of a deal card (D2): the protection first, then whether the Consent_Gate allows a follow-up. */
export function dealBadge(p: { status: "active" | "withdrawn" | "erased"; minor: boolean; basisValid: boolean }): BadgeKind {
  if (p.status === "erased") return "details_erased";
  if (p.status === "withdrawn") return "blocked_withdrawn";
  if (p.minor) return "minor_guardian";
  return p.basisValid ? "consent_valid" : "no_basis";
}

/** The "Minor · guardian request" detail (CR1-R46.2): pending, confirmed or expired, or "no link yet" before the first request. */
export const guardianDetail = (s: GuardianStatus | null): string => (s ? GUARDIAN_STATUS_WORDS[s] : "no link yet");

// ---- People marked as under 18 (CR1-R46.2) ----

/** A person with people.minor_flag, deal or not, for the "Minor protected" chip. */
export interface BoardMinorInput {
  personId: string;
  name: string;
  status: "active" | "withdrawn" | "erased";
  guardian: GuardianStatus | null;
}

export interface MinorListView {
  title: string;
  sentence: string;
  items: { key: string; title: string; href: string | null; badgeDetail: string; reason: string }[];
}

/**
 * The "Minor protected" chip lists every person marked as under 18, with or without a deal, under the deal cards. Names follow
 * OD-P = A, as on the cards. An erased person is left out: nothing about them is shown.
 */
export function minorListView(minors: readonly BoardMinorInput[], viewer: BoardViewer): MinorListView {
  const items = minors
    .filter((m) => m.status !== "erased")
    .map((m) => {
      const shown = protectedDisplay({ status: m.status, minor: true }, viewer);
      const named = shown.showName;
      return {
        key: m.personId,
        title: named ? (clean(m.name) ?? "Unnamed contact") : PROTECTED_TITLE,
        href: named && UUID.test(m.personId) ? `/people/${m.personId}#guardian` : null,
        badgeDetail: guardianDetail(m.guardian),
        reason: shown.reason ? PROTECTED_REASONS[shown.reason] : PROTECTED_REASONS.minor,
      };
    })
    .sort((a, b) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
  return {
    title: "People marked as under 18",
    sentence: items.length === 0 ? "Nobody is marked as under 18." : `${plural(items.length, "person is", "people are")} marked as under 18. Nobody contacts them until a guardian agrees.`,
    items,
  };
}

// ---- Deal cards (CR1-R31.3) ----

export type CaptureTag = "hot" | "warm" | "cold";
const TAG_TINTS: Record<CaptureTag, PillTint> = { hot: "coral", warm: "sun", cold: "glass" };

/** A confirmed price Fact with its quote, as the board reads it; `simulated` when a Simulator read it (CR1-R14.1). */
export interface BoardEvidence extends PriceEvidence {
  simulated: boolean;
}

/** One deal and what the board needs to know about its person, as pipeline-board-store.ts reads it. */
export interface BoardDealInput {
  id: string;
  personId: string;
  name: string;
  status: "active" | "withdrawn" | "erased";
  minor: boolean;
  stage: DealStage;
  /** The quoted value in paise, or null. */
  valueMinor: number | null;
  /** The value confirmed when the deal was won, in paise, or null. */
  closedValueMinor: number | null;
  /** The deal is in rupees (currency INR or unset); other currencies are neither shown nor summed. */
  inr: boolean;
  organisation: string | null;
  /** The Event of the person's latest capture, or null. */
  event: string | null;
  /** The tag of the person's latest capture, or null. */
  tag: CaptureTag | null;
  /** The person is active and the Consent_Gate allows a follow_up Draft on WhatsApp or email (moveStage's own rule). */
  basisValid: boolean;
  /** For a minor: the status of their newest Guardian_Request, or null when none was made (CR1-R46.2). */
  guardian?: GuardianStatus | null;
  /** The Next_Action_Engine's facts for the person (loadPersonFacts). */
  facts: NextActionFacts;
  evidence: BoardEvidence[];
}

export interface DealCardView {
  id: string;
  personId: string;
  stage: DealStage;
  column: BoardColumnId;
  /** The stored stage when the column does not name it ("Negotiating" in Quoted; any stage in Quiet), else null (CR2-R10.1). */
  stageBadge: string | null;
  /** Shown as "Protected contact" with the reason only (OD-P = A). */
  hidden: boolean;
  /** The name, or "Protected contact". */
  title: string;
  /** The Stitch Board link on the name; null for a hidden card. */
  href: string | null;
  /** The plain reason a person is protected, or null. */
  protectedReason: string | null;
  tag: { label: "HOT" | "WARM" | "COLD"; tint: PillTint } | null;
  /** "Organisation · Event", either part when known. */
  context: string | null;
  badge: BadgeKind;
  /** The badge's detail: for "Minor · guardian request", the request's status (CR1-R46.2); otherwise null. */
  badgeDetail: string | null;
  /** "₹88,000", or null when nothing was quoted. */
  amount: string | null;
  /** The quote that states the amount, shown under it. */
  evidence: { quote: string; simulated: boolean } | null;
  next: { label: string; reason: string; simulated: boolean } | null;
  /** "Stitch X-ray": the person's page. */
  xrayHref: string | null;
  /** "Move to …" (valid basis only): the route and the stages the stage rule allows. */
  move: { action: string; targets: { stage: DealStage; label: string }[] } | null;
  /** "Inspect rule" when there is no valid basis: /consent for the owner, the person's page otherwise. */
  inspect: { href: string; label: string } | null;
  /** The paise this card adds to the quoted-value sums (CR1-R30.4); 0 when it does not count. */
  quotedMinor: number;
  /** What the filters read: only what the card shows. */
  filter: { consentValid: boolean; hot: boolean; owesReply: boolean; minor: boolean; text: string[]; rupees: number | null; valueMinor: number | null };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = (s: string | null): string | null => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t === "" ? null : t;
};
const MAX_QUOTE_CHARS = 240;
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The Fact whose quote backs the deal's quoted value (quoteBacksValue, the Today rule), or null. */
export function backingEvidence(valueMinor: number | null, evidence: readonly BoardEvidence[]): BoardEvidence | null {
  if (valueMinor === null) return null;
  return evidence.find((e) => quoteBacksValue(valueMinor, [e])) ?? null;
}

/**
 * CR1-R30.4: a deal adds its quoted value to the sums when its person is active with a valid basis, it is in rupees, and a
 * price Fact with a quote states the amount (the rule of the Today "Quoted value" card).
 */
export function countedValue(d: Pick<BoardDealInput, "status" | "basisValid" | "inr" | "valueMinor" | "evidence">): number {
  if (d.status !== "active" || !d.basisValid || !d.inr || d.valueMinor === null || d.valueMinor <= 0) return 0;
  return backingEvidence(d.valueMinor, d.evidence) ? d.valueMinor : 0;
}

export function dealCard(d: BoardDealInput, column: BoardColumnId, viewer: BoardViewer, at: Date): DealCardView {
  const shown = protectedDisplay(d, viewer);
  const badge = dealBadge(d);
  const reason = shown.reason ? PROTECTED_REASONS[shown.reason] : null;
  const personPath = UUID.test(d.personId) ? `/people/${d.personId}` : null;
  const action = `/api/opportunities/${encodeURIComponent(d.id)}/move`;
  const move = d.basisValid && d.status === "active" ? { action, targets: moveTargets(d.stage).map((stage) => ({ stage, label: STAGE_LABELS[stage] })) } : null;
  const inspect = move ? null : { href: viewer.role === "owner" ? "/consent" : (personPath ?? "/people"), label: "Inspect rule" };
  const badgeDetail = badge === "minor_guardian" ? guardianDetail(d.guardian ?? null) : null;
  const base = { id: d.id, personId: d.personId, stage: d.stage, column, stageBadge: stageBadge(d.stage, column), badge, badgeDetail, protectedReason: reason, move, inspect, quotedMinor: countedValue(d) };
  if (!shown.showName) {
    return {
      ...base,
      hidden: true,
      // A protected card shows only "Protected contact" and the reason (OD-P = A).
      stageBadge: null,
      title: PROTECTED_TITLE,
      href: null,
      tag: null,
      context: null,
      amount: null,
      evidence: null,
      next: null,
      xrayHref: null,
      filter: { consentValid: false, hot: false, owesReply: false, minor: shown.reason === "minor", text: [], rupees: null, valueMinor: null },
    };
  }
  const shownMinor = d.stage === "won" ? (d.closedValueMinor ?? d.valueMinor) : d.valueMinor;
  const amountMinor = d.inr && shownMinor !== null && Number.isSafeInteger(shownMinor) && shownMinor > 0 ? shownMinor : null;
  const backing = d.inr ? backingEvidence(d.valueMinor, d.evidence) : null;
  const a = nextAction(d.facts, at);
  const org = clean(d.organisation);
  const event = clean(d.event);
  const context = [org, event].filter((x): x is string => x !== null).join(" · ") || null;
  const name = clean(d.name) ?? "Unnamed contact";
  return {
    ...base,
    hidden: false,
    title: name,
    href: personPath,
    tag: d.tag ? { label: d.tag.toUpperCase() as "HOT" | "WARM" | "COLD", tint: TAG_TINTS[d.tag] } : null,
    context,
    amount: amountMinor === null ? null : formatInr(amountMinor),
    evidence: backing ? { quote: clip(backing.quote.replace(/\s+/g, " ").trim(), MAX_QUOTE_CHARS), simulated: backing.simulated } : null,
    next: { label: ACTION_LABELS[a.kind], reason: a.reason, simulated: a.simulated },
    xrayHref: personPath,
    filter: {
      consentValid: badge === "consent_valid",
      hot: d.tag === "hot",
      owesReply: d.status === "active" && d.facts.awaitingMyReply,
      minor: d.minor,
      text: [name, org, event, d.tag].filter((x): x is string => x !== null),
      rupees: amountMinor === null ? null : Math.floor(amountMinor / 100),
      valueMinor: amountMinor,
    },
  };
}

// ---- Filtering (pure, unit tested) ----

const fold = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

export function matchesChip(c: Pick<DealCardView, "filter">, chip: BoardChip): boolean {
  switch (chip) {
    case "consent_valid":
      return c.filter.consentValid;
    case "hot_expo":
      return c.filter.hot;
    case "owes_reply":
      return c.filter.owesReply;
    case "minor":
      return c.filter.minor;
    default:
      return true;
  }
}

/**
 * The search over what a card shows: name, organisation, event and tag (folded, so case and accents do not matter), and the
 * amount, as digits ("88000", "88,000", "₹88,000") or as a written amount ("Rs 1.45 lakh"). A blank search matches every card;
 * a hidden card matches no other search, so searching a name never shows a protected person's card.
 */
export function matchesSearch(c: Pick<DealCardView, "filter">, q: string): boolean {
  const query = fold(q);
  if (query === "") return true;
  if (c.filter.text.some((t) => fold(t).includes(query))) return true;
  if (c.filter.rupees === null || c.filter.valueMinor === null) return false;
  const digits = query.replace(/^(?:₹|rs\.?|inr)\s*/, "").replace(/[\s,]/g, "");
  if (/^\d+$/.test(digits) && String(c.filter.rupees).includes(digits)) return true;
  return rupeeAmountsIn(q).includes(c.filter.valueMinor);
}

/** Cards that pass the chip and the search (the funnel stage is applied to the columns afterwards). */
export function filterCards<T extends Pick<DealCardView, "filter">>(cards: readonly T[], f: Pick<BoardFilters, "chip" | "q">): T[] {
  return cards.filter((c) => matchesChip(c, f.chip) && matchesSearch(c, f.q));
}

/** The width of a funnel bar, in whole percent: the share of the total, in 4% steps, at least 12% (D2). */
export const MIN_BAR_PERCENT = 12;
export function barPercent(count: number, total: number): number {
  if (!(total > 0) || !(count > 0)) return MIN_BAR_PERCENT;
  const stepped = Math.round(((Math.min(count, total) / total) * 100) / 4) * 4;
  return Math.min(100, Math.max(MIN_BAR_PERCENT, stepped));
}
/** Every width barPercent can give, for the stylesheet's classes (styles/pages/pipeline.css). */
export const BAR_PERCENTS: readonly number[] = Array.from({ length: (100 - MIN_BAR_PERCENT) / 4 + 1 }, (_, i) => MIN_BAR_PERCENT + i * 4);

// ---- The page (CR1-R30, CR1-R31) ----

export interface FunnelItemView {
  id: FunnelStage;
  label: string;
  count: number;
  /** One of BAR_PERCENTS. */
  barPercent: number;
  pressed: boolean;
}

export interface ChipView {
  id: BoardChip;
  label: string;
  pressed: boolean;
}

export interface BoardColumnView {
  id: BoardColumnId;
  label: string;
  count: number;
  sumMinor: number;
  /** "Quoted value ₹88,000" (OD-U: "Quoted value", never "Recoverable"). */
  sumLabel: string;
  cards: DealCardView[];
  empty: string;
  /** The stage a drop on this column stores (stageForColumn); null for Quiet, which cannot be set by hand. */
  dropStage: DealStage | null;
  /** Why a drop here is refused (Quiet), shown by the drag and drop island. */
  dropRefusal: string | null;
}

export interface PipelineBoardView {
  state: "ready" | "empty" | "error";
  kicker: string;
  /** The one plain sentence that opens the page (AC-R34.9). */
  sentence: string;
  action: { label: string; href: string } | null;
  /** The empty board's second way in (CR2-R20.5): add a person by hand with the quick lead. */
  addPerson: { label: string; href: string } | null;
  filters: BoardFilters;
  /** The page's own path with the filters: the `back` of every move form. */
  back: string;
  funnel: { title: string; hint: string; items: FunnelItemView[]; showAll: { label: string; href: string }; hidden: { name: string; value: string }[] };
  chips: { items: ChipView[]; hidden: { name: string; value: string }[] };
  search: { label: string; value: string; hidden: { name: string; value: string }[] };
  /** The quoted-value sum of the columns on screen (CR1-R30.4). */
  total: { label: string; minor: number };
  columns: BoardColumnView[];
  /** Cards on screen after every filter. */
  shown: number;
  /** When the filters leave nothing: a plain line and a link that clears them. */
  noMatch: { text: string; href: string; label: string } | null;
  /** "Moved {name} to {stage}" after a move (role status). */
  notice: string | null;
  /** A refused move, from the fixed table (role alert). */
  error: string | null;
  /** The people marked as under 18, shown while the "Minor protected" chip is pressed (CR1-R46.2); null otherwise. */
  minors: MinorListView | null;
}

export type BoardLoad = { ok: true; ctx: WorkspaceContext; deals: BoardDealInput[]; stalled: ReadonlySet<string>; minors?: BoardMinorInput[] } | { ok: false };

export interface BoardNotice {
  moved?: string;
  deal?: string;
  error?: string;
}

export const EMPTY_COLUMN = "No matching contacts in this column.";
/** The funnel card's title and the line under it (D2: "Value flow funnel. Click a stage to filter the board"). */
export const FUNNEL_TITLE = "Value flow funnel";
export const FUNNEL_HINT = "Click a stage to filter the board.";
const quoted = (minor: number): string => `Quoted value ${formatInr(minor)}`;
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The h1 sentence: the open deals and how many went quiet, over the whole board (filters do not change it). */
export function boardSentence(cards: readonly Pick<DealCardView, "column">[]): string {
  const open = cards.filter((c) => c.column !== "won" && c.column !== "lost").length;
  const quiet = cards.filter((c) => c.column === "quiet").length;
  if (cards.length === 0) return "You have no deals yet";
  if (open === 0) return "No deal is open on your board";
  const head = `${plural(open, "open deal is", "open deals are")} on your board`;
  return quiet === 0 ? head : `${head}, and ${quiet} ${quiet === 1 ? "has" : "have"} gone quiet`;
}

export function pipelineBoardView(load: BoardLoad, filters: BoardFilters, viewer: BoardViewer, notice: BoardNotice = {}, system?: () => Date): PipelineBoardView {
  const back = boardHref(filters);
  const shell = {
    kicker: "Pipeline",
    addPerson: null,
    filters,
    back,
    funnel: { title: FUNNEL_TITLE, hint: FUNNEL_HINT, items: [], showAll: { label: "Show all stages", href: boardHref({ ...filters, stage: "all" }) }, hidden: hiddenFields(filters, "stage") },
    chips: { items: [], hidden: hiddenFields(filters, "chip") },
    search: { label: SEARCH_LABEL, value: filters.q, hidden: hiddenFields(filters, "q") },
    total: { label: quoted(0), minor: 0 },
    columns: [],
    shown: 0,
    noMatch: null,
    error: moveErrorMessage(notice.error),
    minors: load.ok && filters.chip === "minor" ? minorListView(load.minors ?? [], viewer) : null,
  };
  if (!load.ok) return { ...shell, state: "error", sentence: "Your pipeline could not be loaded", action: { label: "Try again", href: back }, notice: null };

  const at = now(load.ctx, system);
  // Every deal as its card, in its column (stalled wins over the stored stage of an open deal).
  const all = buildBoard(load.deals, load.stalled, { showLost: true }).flatMap((col) => col.deals.map((d) => dealCard(d, col.id, viewer, at)));
  const named = new Map(all.map((c) => [c.id, c.title]));
  const movedName = notice.deal !== undefined ? (named.get(notice.deal) ?? "the deal") : "the deal";
  const movedText = movedNotice(notice.moved, movedName);
  if (all.length === 0)
    return { ...shell, state: "empty", sentence: boardSentence(all), action: { label: "Add your first import", href: "/imports/new" }, addPerson: { ...ADD_PERSON }, notice: movedText };

  const showLost = filters.chip === "show_lost";
  const matching = filterCards(all, filters).filter((c) => showLost || c.column !== "lost");
  const byColumn = (id: BoardColumnId) => matching.filter((c) => c.column === id);
  const people = new Set(matching.map((c) => c.personId)).size;
  const items: FunnelItemView[] = FUNNEL_STAGES.map((id) => {
    const count = id === "all" ? people : byColumn(id).length;
    return { id, label: FUNNEL_LABELS[id], count, barPercent: id === "all" ? 100 : barPercent(count, people), pressed: filters.stage === id };
  });

  const columns: BoardColumnView[] = BOARD_COLUMNS.filter((id) => (id !== "lost" || showLost) && (filters.stage === "all" || id === filters.stage))
    .map((id) => {
      const cards = byColumn(id);
      const sumMinor = cards.reduce((n, c) => n + c.quotedMinor, 0);
      const dropStage = stageForColumn(id);
      return { id, label: COLUMN_LABELS[id], count: cards.length, sumMinor, sumLabel: quoted(sumMinor), cards, empty: EMPTY_COLUMN, dropStage, dropRefusal: dropStage === null ? MOVE_REFUSALS.quiet : null };
    });
  const totalMinor = columns.reduce((n, c) => n + c.sumMinor, 0);
  const shown = columns.reduce((n, c) => n + c.count, 0);
  const filtered = filters.stage !== "all" || filters.chip !== "all" || filters.q !== "";
  return {
    ...shell,
    state: "ready",
    sentence: boardSentence(all),
    action: null,
    funnel: { ...shell.funnel, items },
    chips: { ...shell.chips, items: BOARD_CHIPS.map((id) => ({ id, label: CHIP_LABELS[id], pressed: filters.chip === id })) },
    total: { label: quoted(totalMinor), minor: totalMinor },
    columns,
    shown,
    noMatch: shown === 0 && filtered ? { text: "No deals match these filters.", href: "/pipeline", label: "Clear the filters" } : null,
    notice: movedText,
  };
}
