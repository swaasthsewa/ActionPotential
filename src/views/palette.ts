// The command palette (CR-01 task 46.1; CR1-R47.1, S-17). Pure: no I/O, no React. Shared by the island
// (components/shell/command-palette.tsx), the layout's chrome model (components/shell/chrome-model.ts, which builds the pages
// and actions for the session's role) and GET /api/palette (app/api/palette/route.ts, which finds people).
//   - Pages are the member nav links (components/nav-model.ts) plus the /admin tabs for an owner.
//   - People come from GET /api/palette?q=: name and organisation only, at most PALETTE_PEOPLE_MAX, never a contact detail.
//   - Actions are fixed links, filtered by role.
// Matching folds case and accents; results keep the order Pages, People, Actions and are ranked inside each group.
import type { Role } from "../platform/auth/roles.ts";
import { ADMIN_TABS, adminTabHref } from "./admin.ts";

// ---------- words ----------

export const PALETTE_TITLE = "Search or jump";
/** The visible label above the input (CR1-R47.1 "a visible label"). */
export const PALETTE_INPUT_LABEL = "Search or jump to a page, a person or an action";
export const PALETTE_EMPTY = "No match. Try a name or a page.";
export const PALETTE_PEOPLE_ERRORS = {
  // Both the palette's own limit and the workspace's API limit (CR2-R8.1) answer 429, so the words fit either.
  rate_limited: "Too many requests in one minute, so people are not shown for now. Pages and actions still work. Try again in a minute.",
  signed_out: "Your session has ended, so people cannot be searched. Sign in again.",
  unavailable: "People could not be searched just now. Pages and actions still work.",
} as const;
export type PalettePeopleError = keyof typeof PALETTE_PEOPLE_ERRORS;

export const GROUP_LABELS = { page: "Pages", person: "People", action: "Actions" } as const;

/** "1 result", "12 results", or the empty sentence. Read out by the palette's status line. */
export function resultsText(n: number): string {
  if (n === 0) return PALETTE_EMPTY;
  return `${n} ${n === 1 ? "result" : "results"}`;
}

// ---------- limits (the route) ----------

/** Searches per signed-in session per minute. */
export const PALETTE_LIMIT_PER_MINUTE = 60;
/** The most people one answer lists. */
export const PALETTE_PEOPLE_MAX = 8;
/** The longest query read; the rest is ignored. */
export const PALETTE_QUERY_MAX = 80;
/** The island waits this long after the last key before it asks for people. */
export const PALETTE_DEBOUNCE_MS = 150;

// ---------- entries ----------

export type PaletteKind = "page" | "person" | "action";

/**
 * What choosing an entry does beyond following its link: `expo` follows the latest event's Expo Mode once the route has named
 * it, `brief` presses Today's "Copy weekly team brief" button when it is on the page.
 */
/** `quick_lead` presses the page's quick lead button when it is there, otherwise opens /people/new (CR2-R20.1). */
export type PaletteSpecial = "expo" | "brief" | "quick_lead";

/** The quick lead drawer's opening button (components/quick-lead/quick-lead-model.ts QUICK_LEAD_BUTTON_ID). */
export const QUICK_LEAD_BUTTON_ID = "quick-lead-open";

export interface PaletteEntry {
  id: string;
  kind: PaletteKind;
  label: string;
  /** A short second line (a person's organisation, where an action goes). */
  hint: string | null;
  href: string;
  /** Other words that find this entry. */
  keywords: readonly string[];
  special?: PaletteSpecial;
}

export interface PalettePage {
  href: string;
  label: string;
}

/** A person as the palette shows them: the id for the link, the name and the organisation. No contact detail. */
export interface PalettePerson {
  id: string;
  name: string;
  organisation: string | null;
}

/** Today's brief button carries this id, so the palette can press it on Today and link to it from anywhere else. */
export const BRIEF_BUTTON_ID = "weekly-brief";

const PAGE_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  "/": ["home", "dashboard"],
  "/events": ["expo", "booth", "fair"],
  "/imports": ["whatsapp", "mail", "upload"],
  "/review": ["check", "duplicates"],
  "/people": ["contacts", "person"],
  "/pipeline": ["board", "deals", "stages"],
  "/revival": ["revive", "quiet", "stalled"],
  "/approvals": ["drafts", "messages", "send"],
  "/consent": ["ledger", "receipts", "withdraw"],
  "/admin": ["settings", "workspace"],
};

interface ActionSpec {
  id: string;
  label: string;
  hint: string;
  href: string;
  keywords: readonly string[];
  ownerOnly?: boolean;
  special?: PaletteSpecial;
}

const ACTIONS: readonly ActionSpec[] = [
  { id: "add-event", label: "Add an event", hint: "Events", href: "/events/new", keywords: ["new event", "booth", "expo"], ownerOnly: true },
  { id: "start-import", label: "Start an import", hint: "Imports", href: "/imports/new", keywords: ["whatsapp", "mail", "upload"] },
  { id: "add-person", label: "Add a person", hint: "People", href: "/people/new", keywords: ["quick lead", "new person", "new contact", "lead"], special: "quick_lead" },
  { id: "expo-latest", label: "Open Expo Mode for the latest event", hint: "Events", href: "/events", keywords: ["capture", "card", "booth"], special: "expo" },
  { id: "revival", label: "Open the revival queue", hint: "Revival", href: "/revival", keywords: ["revive", "quiet", "stalled"] },
  { id: "approvals", label: "Open the Approval desk", hint: "Approvals", href: "/approvals", keywords: ["drafts", "send"] },
  { id: "copy-brief", label: "Copy weekly team brief", hint: "Today", href: `/#${BRIEF_BUTTON_ID}`, keywords: ["summary", "report"], special: "brief" },
];

/**
 * The fixed entries for a role: the nav pages it sees (in nav order), the /admin tabs for an owner, then the actions it may
 * take. `pages` is navLinks(role, path) from components/nav-model.ts, which already leaves the owner pages out for staff.
 */
export function paletteEntries(role: Role, pages: readonly PalettePage[]): PaletteEntry[] {
  const out: PaletteEntry[] = pages.map((p) => ({
    id: `page:${p.href}`,
    kind: "page",
    label: p.label,
    hint: null,
    href: p.href,
    keywords: PAGE_KEYWORDS[p.href] ?? [],
  }));
  if (role === "owner") {
    for (const t of ADMIN_TABS) {
      out.push({ id: `page:admin:${t.id}`, kind: "page", label: `Admin: ${t.label}`, hint: null, href: adminTabHref(t.id), keywords: ["admin", "settings"] });
    }
  }
  for (const a of ACTIONS) {
    if (a.ownerOnly && role !== "owner") continue;
    out.push({ id: `action:${a.id}`, kind: "action", label: a.label, hint: a.hint, href: a.href, keywords: a.keywords, ...(a.special ? { special: a.special } : {}) });
  }
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function personEntry(p: PalettePerson): PaletteEntry {
  return { id: `person:${p.id}`, kind: "person", label: p.name, hint: p.organisation, href: `/people/${p.id}`, keywords: p.organisation ? [p.organisation] : [] };
}

/** Where an entry goes once the route has said which event is the latest (null: none yet, so Events). */
export function entryHref(e: PaletteEntry, latestEventId: string | null): string {
  if (e.special === "expo" && latestEventId && UUID.test(latestEventId)) return `/capture/${latestEventId}`;
  return e.href;
}

// ---------- matching and ranking ----------

/** Lower case, accents removed, runs of space as one. */
export function fold(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** The query as the route and the island read it: trimmed, single-spaced and at most PALETTE_QUERY_MAX characters. */
export function paletteQuery(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\s+/g, " ").trim().slice(0, PALETTE_QUERY_MAX).trim();
}

/** 0 the whole text, 1 its start, 2 the start of a word, 3 anywhere; null no match. Both sides already folded. */
export function matchRank(text: string, q: string): number | null {
  if (q === "") return null;
  if (text === q) return 0;
  if (text.startsWith(q)) return 1;
  if (text.includes(` ${q}`) || text.includes(`-${q}`) || text.includes(`(${q}`)) return 2;
  if (text.includes(q)) return 3;
  return null;
}

/** The best rank of the label, or of a keyword one step lower; null when neither matches. */
export function entryRank(e: PaletteEntry, q: string): number | null {
  const fq = fold(q);
  const label = matchRank(fold(e.label), fq);
  let best = label;
  for (const k of e.keywords) {
    const r = matchRank(fold(k), fq);
    if (r !== null && (best === null || r + 4 < best)) best = r + 4;
  }
  return best;
}

export interface PaletteGroup {
  kind: PaletteKind;
  label: string;
  options: PaletteEntry[];
}

/**
 * The groups to show for a query. An empty query lists every page and action in their fixed order. Otherwise each entry that
 * matches is kept, ranked best first (ties keep their order), and empty groups are left out. People are filtered again here
 * so an answer for an earlier, shorter query never shows a person the current query does not match.
 */
export function paletteResults(entries: readonly PaletteEntry[], people: readonly PalettePerson[], query: string): PaletteGroup[] {
  const q = fold(paletteQuery(query));
  const all = [...entries.filter((e) => e.kind === "page"), ...people.slice(0, PALETTE_PEOPLE_MAX).map(personEntry), ...entries.filter((e) => e.kind === "action")];
  const groups: PaletteGroup[] = [];
  for (const kind of ["page", "person", "action"] as const) {
    const of = all.filter((e) => e.kind === kind);
    let options: PaletteEntry[];
    if (q === "") options = kind === "person" ? [] : of;
    else {
      options = of
        .map((e, i) => ({ e, i, r: entryRank(e, q) }))
        .filter((x): x is { e: PaletteEntry; i: number; r: number } => x.r !== null)
        .sort((a, b) => a.r - b.r || a.i - b.i)
        .map((x) => x.e);
    }
    if (options.length > 0) groups.push({ kind, label: GROUP_LABELS[kind], options });
  }
  return groups;
}

/** The options in the order they are shown, which is the order the arrow keys walk. */
export const flatOptions = (groups: readonly PaletteGroup[]): PaletteEntry[] => groups.flatMap((g) => g.options);

// ---------- keyboard ----------

/** Ctrl K, or Cmd K on a Mac, with no other modifier. */
export function isPaletteShortcut(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k";
}

/** The shortcut as the button shows it: Cmd K on Apple devices, Ctrl K everywhere else (and before the island runs). */
export function shortcutLabel(platform: string | null | undefined): string {
  return /mac|iphone|ipad|ipod/i.test(platform ?? "") ? "Cmd K" : "Ctrl K";
}

/**
 * The top bar button's accessible name: the visible words in their order, "Search or jump, Ctrl K", so speech users can say
 * what they see (WCAG 2.5.3). Not "(Ctrl K)": a name check drops words in brackets, so the visible "Ctrl K" would be missing.
 */
export const paletteButtonName = (shortcut: string): string => `${PALETTE_TITLE}, ${shortcut}`;

/**
 * The active option after an arrow key, with `count` options and -1 meaning none. Down and up wrap; with no options nothing is
 * active. Any other key returns null: the input keeps it (Home and End move the caret, as the combobox pattern says).
 */
export function moveActive(active: number, count: number, key: string): number | null {
  if (key !== "ArrowDown" && key !== "ArrowUp") return null;
  if (count === 0) return -1;
  if (key === "ArrowDown") return active < 0 || active >= count - 1 ? 0 : active + 1;
  return active <= 0 || active >= count ? count - 1 : active - 1;
}

/** After the results change: the same option stays active while it is still listed, otherwise the first one is. */
export function activeAfterResults(previousId: string | null, options: readonly PaletteEntry[]): number {
  if (options.length === 0) return -1;
  const i = previousId === null ? -1 : options.findIndex((o) => o.id === previousId);
  return i >= 0 ? i : 0;
}

/** The DOM id of an option, for aria-activedescendant. Ids are made only of the entry id's safe characters. */
export const optionDomId = (prefix: string, entryId: string): string => `${prefix}-${entryId.replace(/[^A-Za-z0-9_-]/g, "_")}`;

// ---------- the route ----------

export interface PaletteAnswer {
  ok: true;
  people: PalettePerson[];
  /** The newest event of the workspace, for "Open Expo Mode for the latest event"; null when it has none. */
  latestEventId: string | null;
}

export interface PaletteSearchDeps {
  workspaceId: string;
  /** People whose name or organisation contains the query (best first, at most `limit`) and the newest event's id. */
  search(workspaceId: string, query: string, limit: number): Promise<{ people: PalettePerson[]; latestEventId: string | null }>;
}

/** Copies only the three shown fields, so a store that returned more could never pass a contact detail to the browser. */
const shown = (p: PalettePerson): PalettePerson => ({ id: String(p.id), name: String(p.name), organisation: p.organisation == null ? null : String(p.organisation) });

/**
 * GET /api/palette after the session and rate checks. Reads only. An empty query asks for no people (the island calls it so
 * when it opens, to learn the latest event).
 */
export async function paletteSearchAction(deps: PaletteSearchDeps, rawQuery: string | null): Promise<PaletteAnswer> {
  const q = paletteQuery(rawQuery);
  const r = await deps.search(deps.workspaceId, q, q === "" ? 0 : PALETTE_PEOPLE_MAX);
  const people = q === "" ? [] : r.people.slice(0, PALETTE_PEOPLE_MAX).map(shown);
  return { ok: true, people, latestEventId: r.latestEventId && UUID.test(r.latestEventId) ? r.latestEventId : null };
}

export type PaletteRouteAnswer =
  | { status: 200; body: PaletteAnswer; headers: Record<string, string> }
  | { status: 401 | 403 | 429 | 503; body: { ok: false; error: "signed_out" | "cross_site" | "rate_limited" | "unavailable"; message: string }; headers: Record<string, string> };

/** The per-workspace API limiter's refusal as the route passes it through (src/api-limit.ts ApiLimitRefusal). */
export interface PaletteLimited<L> {
  limited: L;
}

/**
 * GET /api/palette's answer: a JSON answer, or the API limiter's refusal, which the route turns into apiLimitResponse (429
 * with Retry-After; CR2-R8.1) so a limited request is never mistaken for a signed-out one.
 */
export type PaletteRouteResult<L> = PaletteRouteAnswer | PaletteLimited<L>;

export const isPaletteLimited = <L>(r: PaletteRouteResult<L>): r is PaletteLimited<L> => "limited" in r;

export interface PaletteRouteDeps<L = never> {
  /** The request's Sec-Fetch-Site header: a browser marks a fetch from another site "cross-site". */
  secFetchSite: string | null;
  /**
   * The signed-in session; null when there is none; `{ limited }` when requireSession found a session but the workspace's
   * API limiter refused the request (CR2-R8.1).
   */
  session(): Promise<{ userId: string; workspaceId: string } | PaletteLimited<L> | null>;
  /** The per-session limiter (PALETTE_LIMIT_PER_MINUTE a minute). */
  limiter: { hit(key: string): { allowed: boolean; retryAfterSeconds: number } };
  /** The workspace's store, built only after the checks pass. */
  store(): Promise<Pick<PaletteSearchDeps, "search">>;
  onError(e: unknown): void;
}

/**
 * The whole of GET /api/palette: a cross-site fetch is refused, then the session is checked (a workspace over its API limit
 * gets the limiter's refusal back, not "signed out"), then the session's own limiter, then the search runs in the session's
 * workspace. Every refusal says why in plain words.
 */
export function paletteRoute(deps: PaletteRouteDeps<never>, rawQuery: string | null): Promise<PaletteRouteAnswer>;
export function paletteRoute<L>(deps: PaletteRouteDeps<L>, rawQuery: string | null): Promise<PaletteRouteResult<L>>;
export async function paletteRoute<L>(deps: PaletteRouteDeps<L>, rawQuery: string | null): Promise<PaletteRouteResult<L>> {
  if (deps.secFetchSite === "cross-site") return { status: 403, body: { ok: false, error: "cross_site", message: "Requests from another site are refused." }, headers: {} };
  const unavailable = (e: unknown): PaletteRouteAnswer => {
    deps.onError(e);
    return { status: 503, body: { ok: false, error: "unavailable", message: PALETTE_PEOPLE_ERRORS.unavailable }, headers: {} };
  };
  let gate: { userId: string; workspaceId: string } | PaletteLimited<L> | null;
  try {
    gate = await deps.session();
  } catch (e) {
    return unavailable(e);
  }
  if (gate && "limited" in gate) return { limited: gate.limited };
  const session = gate;
  if (!session) return { status: 401, body: { ok: false, error: "signed_out", message: PALETTE_PEOPLE_ERRORS.signed_out }, headers: {} };
  const hit = deps.limiter.hit(`palette:${session.userId}:${session.workspaceId}`);
  if (!hit.allowed) {
    return { status: 429, body: { ok: false, error: "rate_limited", message: PALETTE_PEOPLE_ERRORS.rate_limited }, headers: { "Retry-After": String(hit.retryAfterSeconds) } };
  }
  try {
    const store = await deps.store();
    return { status: 200, body: await paletteSearchAction({ workspaceId: session.workspaceId, search: store.search }, rawQuery), headers: {} };
  } catch (e) {
    return unavailable(e);
  }
}

/** The island's reading of the route's JSON: the answer, or null when it is not that shape. */
export function parsePaletteAnswer(v: unknown): Omit<PaletteAnswer, "ok"> | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (o.ok !== true || !Array.isArray(o.people)) return null;
  const people: PalettePerson[] = [];
  for (const p of o.people.slice(0, PALETTE_PEOPLE_MAX)) {
    if (typeof p !== "object" || p === null) return null;
    const r = p as Record<string, unknown>;
    if (typeof r.id !== "string" || !UUID.test(r.id) || typeof r.name !== "string") return null;
    people.push({ id: r.id, name: r.name, organisation: typeof r.organisation === "string" ? r.organisation : null });
  }
  const latest = typeof o.latestEventId === "string" && UUID.test(o.latestEventId) ? o.latestEventId : null;
  return { people, latestEventId: latest };
}

/** The error code for a refused answer's HTTP status. */
export function peopleErrorFor(status: number): PalettePeopleError {
  if (status === 429) return "rate_limited";
  if (status === 401) return "signed_out";
  return "unavailable";
}
