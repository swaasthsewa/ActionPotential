// Where a demo sign-in goes next (CR-01 tasks 37.2 and 38.1; CR1-R24.3, CR1-R25.4, CR1-R25.5, Addendum 15.6, 16.12). Pure, so
// the public showcase, the Judge_Tour island and the demo routes share one allow-list.
//
// A `next` value is either an allow-listed same-site path (with an allow-listed fragment) or a target key whose page has an id
// that exists only inside a demo copy: Expo Mode (`/capture/<event id>`) and a sample person's page (`/people/<person id>`).
// Anything else is ignored, so the sign-in can never be turned into a redirect to another site or an arbitrary path.

/** Paths a demo sign-in may open. Owner-only pages refuse other roles with their own message, as they do today. */
export const DEMO_NEXT_PATHS: readonly string[] = [
  "/",
  "/?view=showcase",
  "/?view=showcase#venn-stage",
  "/pipeline",
  "/people",
  // CR2-R33.2 (W5-05): Judge_Tour step 11, the quick lead page.
  "/people/new",
  "/revival",
  "/approvals",
  "/consent",
  "/consent#trust-panel",
  "/consent#passport-wallet",
  "/events",
  "/imports",
  "/review",
  "/lab",
  // CR-02 W2-K5: a visitor's "Start a demo copy to paste" on /demo opens the new copy back on the paste box.
  "/demo#paste",
  // CR2-R5.2: the deep links of /features and /how-it-works (src/views/marketing.ts).
  "/admin?tab=integrations",
  "/trust#trust-passport-h",
];

/** Pages whose id is made when the demo copy is: they are found in the visitor's own copy after sign-in. */
export const DEMO_NEXT_KEYS = ["expo", "stitch", "card-xray", "minor"] as const;
export type DemoNextKey = (typeof DEMO_NEXT_KEYS)[number];

/**
 * The sample people the keys open. Priya Nair is the person stitched from three sources (her card, the sample chat and the
 * sample mailbox); Rohan Mehta's card was read and kept for review, so his page has the card X-ray. Both are in every owner
 * copy (seed/index.ts; tests/unit/demo-next.test.ts checks the names against the seed). Aarav Patel is the student under 18
 * from the college fair, with his pending Guardian_Request: in the owner's and the admissions officer's copies (CR1-R25.4,
 * CR1-R46.2), and his page opens on its guardian card.
 */
export const DEMO_NEXT_PEOPLE: Readonly<Record<Exclude<DemoNextKey, "expo">, { name: string; hash: string }>> = {
  stitch: { name: "Priya Nair", hash: "" },
  "card-xray": { name: "Rohan Mehta", hash: "#card-xray" },
  minor: { name: "Aarav Patel", hash: "#guardian" },
};

export type DemoNext = { kind: "path"; path: string } | { kind: "expo" } | { kind: "person"; key: Exclude<DemoNextKey, "expo">; name: string; hash: string };

const isKey = (v: string): v is DemoNextKey => (DEMO_NEXT_KEYS as readonly string[]).includes(v);

/** The allow-listed target named by a posted or linked `next` value, or null for anything else. */
export function parseDemoNext(raw: unknown): DemoNext | null {
  if (typeof raw !== "string" || raw.length > 64) return null;
  if (DEMO_NEXT_PATHS.includes(raw)) return { kind: "path", path: raw };
  if (!isKey(raw)) return null;
  if (raw === "expo") return { kind: "expo" };
  return { kind: "person", key: raw, ...DEMO_NEXT_PEOPLE[raw] };
}

/** What a target needs from the visitor's copy. Each lookup returns null when the copy does not hold it. */
export interface DemoNextLookups {
  /** The Event Expo Mode opens on: the copy's most recent trade show, or else its college fair (CR2-R32.8, demoExpoEvent). */
  boothEvent(): Promise<string | null>;
  personByName(name: string): Promise<string | null>;
}

/** Where to send the browser for a target, inside the copy. A missing id falls back to the list the page belongs to. */
export async function resolveDemoNext(next: DemoNext, lookups: DemoNextLookups): Promise<string> {
  if (next.kind === "path") return next.path;
  if (next.kind === "expo") {
    const id = await lookups.boothEvent();
    return id ? `/capture/${encodeURIComponent(id)}` : "/events";
  }
  const id = await lookups.personByName(next.name);
  return id ? `/people/${encodeURIComponent(id)}${next.hash}` : "/people";
}

/**
 * Addendum 16.12: a showcase or Judge_Tour sign-in reuses the visitor's live demo copy instead of making another, when it asks for
 * the owner persona and the visitor is already the owner of a live copy. A staff persona, or a sign-in from /demo without
 * `next`, still makes a new private copy, as before (AC-R13.2a).
 */
export function reusesCopy(input: { persona: string; next: DemoNext | null; member: { role: string; demoCopy: boolean } | null }): boolean {
  return input.next !== null && input.persona === TOUR_PERSONA && input.member !== null && input.member.role === "owner" && input.member.demoCopy;
}

/** The demo sign-in form posts here, with `persona` and `next`. */
export const DEMO_SIGNIN_ACTION = "/api/auth/demo";
/** The persona the showcase links and the Judge_Tour start: the owner sees every page of the tour. */
export const TOUR_PERSONA = "owner";

/**
 * A plain link that starts a demo copy and then opens `next`: the persona page with `next` carried along, so the visitor still
 * chooses a role with one button (a GET link never creates a copy by itself).
 */
export const demoStartHref = (next: string): string => `/demo?next=${encodeURIComponent(next)}`;

/** A link to a target from inside a demo copy: a path as it is, a key through the read-only open route. */
export function copyHref(next: string): string {
  const n = parseDemoNext(next);
  if (!n) return "/";
  return n.kind === "path" ? n.path : `/api/demo/open?to=${encodeURIComponent(next)}`;
}
