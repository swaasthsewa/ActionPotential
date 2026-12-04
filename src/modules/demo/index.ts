// Demo_Service: the Demo_Personas and their private Demo_Copies (AC-R13.1, AC-R13.2a, AC-R13.2c, AC-R13.8, AC-R27.6, AC-R46.1,
// AC-R49.6, AC-R49.12; task 25.2). `planDemoCopy` is pure: it turns the Seed and the Clock reading into the rows of one copy.
// `signInAsPersona` hands the plan to a DemoStore port and starts a session, so one click gives a private Workspace in
// Sandbox_Mode with its own `signing_key_id`, `demo_expires_at` 24 hours ahead and every date relative to the Clock.
// The plan holds no payment details. UNVERIFIED against Postgres: the Postgres DemoStore is not built yet (see docs/build-log.md).
import { randomBytes, randomUUID } from "node:crypto";
import { buildSeed, WORKSPACE_NAME, type Seed, type SeedCapture, type SeedCase, type SeedStalledDeal } from "../../../seed/index.ts";
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import { newSession, type NewSession } from "../../platform/auth/session.ts";
import type { Role } from "../../platform/auth/roles.ts";
import { eventToken, noticeFor, type EventKind } from "../../views/events.ts";
import type { Channel, ConsentPurpose } from "../consent/types.ts";
import type { ReminderKind } from "../next-action/contracts.ts";
import type { CampaignFilter } from "../campaigns/index.ts";

export const DEMO_PERSONAS = ["owner", "booth_staff", "admissions_officer"] as const;
export type DemoPersona = (typeof DEMO_PERSONAS)[number];

export const DEMO_COPY_HOURS = 24;
/**
 * A demo copy's stall window (CR-02 W2-K4, CR2-R31.2): 30 days, not the standard 45, so the judge bar's "+30 days" pill turns
 * the seed's open quoted deal (Suresh Kulkarni, last message 2 days before the copy was made) into a revival candidate. At the
 * copy's start nothing changes: no seeded open deal was last active between 30 and 45 days ago (tests/unit/demo-clock-pg.test.ts).
 */
export const DEMO_STALL_WINDOW_DAYS = 30;
const HOUR_MS = 3_600_000;

export const PERSONA_LABELS: Record<DemoPersona, string> = {
  owner: "Owner",
  booth_staff: "Booth staff",
  admissions_officer: "Admissions officer",
};

/** The role each persona signs in with. Only the owner sees the owner pages; the other two are staff (least privilege). */
export const PERSONA_ROLES: Record<DemoPersona, Role> = { owner: "owner", booth_staff: "staff", admissions_officer: "staff" };

export const isDemoPersona = (v: unknown): v is DemoPersona => typeof v === "string" && (DEMO_PERSONAS as readonly string[]).includes(v);

export interface DemoEventPlan {
  id: string;
  key: string;
  name: string;
  kind: EventKind;
  venue: string;
  startsOn: string;
  endsOn: string;
  noticeText: string;
  noticeVersion: string;
  tokenHash: Buffer;
  captures: SeedCapture[];
}

export interface DemoCopyPlan {
  persona: DemoPersona;
  workspace: {
    id: string;
    name: string;
    /** Always true: a Demo_Copy runs on the Simulators (AC-R13.1, AC-R49.12). */
    sandbox: true;
    signingKeyId: string;
    timezone: "Asia/Kolkata";
    clockOffsetDays: 0;
    /** DEMO_STALL_WINDOW_DAYS: days without contact before an open deal counts as stalled. */
    stallWindowDays: number;
    /** ISO time, 24 hours after creation. */
    demoExpiresAt: string;
  };
  member: { userId: string; email: string; role: Role; displayName: string };
  events: DemoEventPlan[];
  /** Only the owner Demo_Persona's copy holds the stalled deal the Revival page shows. */
  stalledDeal: SeedStalledDeal | null;
  /** The dashboard cases (CR1-R49.1): all in the owner's copy, the minor's in the admissions officer's (casesFor). */
  cases: SeedCase[];
  /** The sample Reminders and campaign (CR2-R31.3): only the owner's copy, which holds the cases they are about. */
  samples: DemoSamples | null;
  createdAt: string;
}

/** A sample Reminder for a seeded person, due `dueInDays` from the copy's Clock (negative: overdue). */
export interface DemoReminderSample {
  person: string;
  dueInDays: number;
  kind: ReminderKind;
  note: string;
}

/** The sample campaign, its first wave launched when the copy is made. Subject and body hold no number (the number check). */
export interface DemoCampaignSample {
  name: string;
  purpose: ConsentPurpose;
  channel: Channel;
  filter: CampaignFilter;
  subject: string;
  body: string;
}

export interface DemoSamples {
  reminders: DemoReminderSample[];
  campaign: DemoCampaignSample;
}

/**
 * CR2-R31.3: what an owner copy shows on Today's reminder list, on /campaigns and on the Approval desk before the judge makes
 * anything. Suresh Kulkarni (seed case owes_reply) asked 2 days ago whether the quote holds for two lots, and his card is a
 * follow-up basis by email; Rohan Mehta (hot_capture) needs drawing instrument boxes. The campaign is a follow-up by email to
 * the people whose card was tagged Hot: follow-up by email is what most seeded people agreed to (Kabir Mehta, Vikram Desai,
 * Suresh Kulkarni, Rohan Mehta), and the Hot filter keeps it small. Rohan Mehta agreed on the booth form and gets a draft;
 * Priya Nair gave her card without agreeing to messages, so the Consent_Gate leaves her out. The filter also keeps it away
 * from the people with an open quoted or negotiating deal: any draft made after a deal went quiet starts the 90-day revival
 * cooldown (AC-R10.5), and Kabir Mehta's revival must stay open in every fresh copy.
 */
export const DEMO_SAMPLES: DemoSamples = {
  reminders: [
    { person: "Suresh Kulkarni", dueInDays: -2, kind: "follow_up", note: "Send the revised catalogue and the price for two lots" },
    { person: "Rohan Mehta", dueInDays: 1, kind: "call", note: "Call about the drawing instrument boxes" },
  ],
  campaign: {
    name: "New term catalogue",
    purpose: "follow_up",
    channel: "email",
    filter: { tag: "hot" },
    subject: "The new term catalogue",
    body: "Hello {name}, the new term catalogue is ready. Reply here if you would like a copy.",
  },
};

export interface PlanDeps {
  /** The consent master key, used only to derive each Event's public token (the same derivation the Events page uses). */
  masterKey: string;
  system?: () => Date;
  newId?: () => string;
  /** Source of a copy's `signing_key_id`. */
  newSigningKeyId?: () => string;
}

/** `demo-` and 96 random bits: unique per copy, so each copy derives its own Ed25519 key (AC-R27.6). */
export const randomSigningKeyId = (): string => `demo-${randomBytes(12).toString("hex")}`;

/**
 * Events a persona sees in its copy. The admissions officer gets the `institutional` Event (AC-R13.2c) and the college fair,
 * where the age rule applies (CR1-R46.2). The owner also gets the two Events of the dashboard cases (CR1-R49.1).
 */
export function eventKeysFor(persona: DemoPersona): string[] {
  if (persona === "owner") return ["expo", "earlier_expo", "open_house", "mumbai_expo", "college_fair"];
  if (persona === "booth_staff") return ["expo", "earlier_expo"];
  return ["open_house", "college_fair"];
}

/**
 * The dashboard cases a persona's copy holds: all of them for the owner (CR1-R49.1); for the admissions officer only the minor
 * at the college fair with his pending Guardian_Request, so "Admissions and minors rule" opens on him (CR1-R25.4, CR1-R46.2).
 */
export function casesFor(persona: DemoPersona, cases: readonly SeedCase[]): SeedCase[] {
  if (persona === "owner") return [...cases];
  if (persona === "admissions_officer") return cases.filter((c) => c.key === "minor_guardian");
  return [];
}

export function planDemoCopy(persona: DemoPersona, ctx: Pick<WorkspaceContext, "clockOffsetDays">, deps: PlanDeps, seed?: Seed): DemoCopyPlan {
  if (!isDemoPersona(persona)) throw new Error("unknown demo persona");
  const at = now(ctx, deps.system);
  const newId = deps.newId ?? randomUUID;
  const workspaceId = newId();
  const s = seed ?? buildSeed(at);
  const wanted = eventKeysFor(persona);
  const events: DemoEventPlan[] = s.events
    .filter((e) => wanted.includes(e.key))
    .map((e) => {
      const id = newId();
      // The college fair template adds its sentence about under-18s (AC-R2.4b).
      const notice = noticeFor({ consentNoticeDefault: null }, e.kind);
      return { id, key: e.key, name: e.name, kind: e.kind, venue: e.venue, startsOn: e.startsOn, endsOn: e.endsOn, noticeText: notice.text, noticeVersion: notice.version, tokenHash: eventToken(deps.masterKey, workspaceId, id).hash, captures: e.captures };
    });
  return {
    persona,
    workspace: {
      id: workspaceId,
      name: s.workspaceName || WORKSPACE_NAME,
      sandbox: true,
      signingKeyId: (deps.newSigningKeyId ?? randomSigningKeyId)(),
      timezone: "Asia/Kolkata",
      clockOffsetDays: 0,
      stallWindowDays: DEMO_STALL_WINDOW_DAYS,
      demoExpiresAt: new Date(at.getTime() + DEMO_COPY_HOURS * HOUR_MS).toISOString(),
    },
    // A reserved .test address that never receives mail; there is no password, sign-in is by the persona button only.
    member: { userId: newId(), email: `${persona.replace("_", "-")}-${workspaceId.slice(0, 8)}@demo.test`, role: PERSONA_ROLES[persona], displayName: PERSONA_LABELS[persona] },
    events,
    stalledDeal: persona === "owner" ? s.stalledDeal : null,
    cases: casesFor(persona, s.cases),
    samples: persona === "owner" ? DEMO_SAMPLES : null,
    createdAt: at.toISOString(),
  };
}

export interface DemoStore {
  /** Writes the whole plan (workspace, owner or staff member, events with their visitor_form tokens, captures, deal, cases) in one transaction. */
  create(plan: DemoCopyPlan): Promise<void>;
  /** Starts a session for the plan's member. */
  createSession(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
}

export interface DemoSignIn {
  plan: DemoCopyPlan;
  session: NewSession;
  /** Where the browser goes next. */
  location: string;
}

/** One-click sign-in (AC-R13.2a, AC-R46.1): a new private copy per click, so two sign-ins never share data. */
export async function signInAsPersona(store: DemoStore, persona: unknown, deps: PlanDeps): Promise<DemoSignIn> {
  if (!isDemoPersona(persona)) throw new Error("unknown demo persona");
  const plan = planDemoCopy(persona, { clockOffsetDays: 0 }, deps);
  await store.create(plan);
  const session = newSession(now({ clockOffsetDays: 0 }, deps.system));
  await store.createSession(plan.member.userId, session.tokenHash, session.expiresAt);
  // Today is "/" (task 39); the admissions officer starts on Events, where the institutional Event is.
  return { plan, session, location: persona === "admissions_officer" ? "/events" : "/" };
}
