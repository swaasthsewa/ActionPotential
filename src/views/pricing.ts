// The /pricing page (CR-01 task 54.4; CR1-R52.4, CR1-R52.5, CR1-R52.7, CR1-R55.1, CR1-R56.6, CR1-R56.7, CR1-R58.1, CR1-P5,
// OD-X = A, OD-Y = A, OD-Z = A, OD-F; Addendum 16.4 to 16.8). Pure: the page passes what src/views/pricing-store.ts read from
// the published_plans and published_service_charges views (or that the read failed), the billing period from the query,
// and the public contact from config. No clock, no store, no AI call.
// While no plan is published, and when the database cannot be reached, the page shows the proposed plans and limits below
// with "Pricing is being finalised. Contact us." The proposals are the draft seed of db/migrations/0029_plans_billing.sql;
// tests/unit/plans-pg.test.ts checks that the two stay the same.
import { formatInr, groupIndian } from "./money.ts";

// ─── Data ───

export const LIMIT_KEYS = [
  "members",
  "events_active",
  "captures_month",
  "imports_month",
  "import_max_mb",
  "ai_tokens_day",
  "ai_tokens_month",
  "mcp_keys",
  "mcp_calls_minute",
  "api_calls_minute",
  "storage_mb",
] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
export type LimitMode = "hard" | "soft";
export interface PlanLimit {
  value: number;
  mode: LimitMode;
}
export type PlanLimits = Partial<Record<LimitKey, PlanLimit>>;

export const CHARGE_KINDS = ["one_time", "monthly", "per_event"] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];

/** One row of the published_plans view. Prices are whole rupees excluding GST; null when the plan is priced per workspace. */
export interface PublishedPlan {
  code: string;
  version: number;
  name: string;
  description: string;
  priceMonthlyInr: number | null;
  priceYearlyInr: number | null;
  features: string[];
  displayOrder: number;
  limits: PlanLimits;
}

/** One row of the published_service_charges view. */
export interface PublishedCharge {
  code: string;
  name: string;
  description: string;
  kind: ChargeKind;
  priceInr: number;
}

/** What the page loader hands over: the two views, or that they could not be read (CR1-P5: never an error page). */
export type PricingSource = { ok: true; plans: PublishedPlan[]; charges: PublishedCharge[] } | { ok: false };

export interface ProposedPlan {
  code: string;
  name: string;
  description: string;
  limits: PlanLimits;
}

const hard = (value: number): PlanLimit => ({ value, mode: "hard" });
const soft = (value: number): PlanLimit => ({ value, mode: "soft" });

/** The draft plans of migration 0029, in display order. The Demo plan is for demo copies only and is never offered here. */
export const PROPOSED_PLANS: readonly ProposedPlan[] = [
  {
    code: "demo",
    name: "Demo",
    description: "For judges and reviewers. Every demo copy gets this plan when it is made.",
    limits: {
      members: soft(10),
      events_active: soft(50),
      captures_month: soft(5000),
      imports_month: soft(200),
      import_max_mb: soft(200),
      ai_tokens_day: hard(100000),
      ai_tokens_month: soft(3100000),
      mcp_keys: soft(5),
      mcp_calls_minute: soft(300),
      api_calls_minute: soft(1200),
      storage_mb: soft(1000),
    },
  },
  {
    code: "starter",
    name: "Starter",
    description: "For one person at a few events.",
    limits: {
      members: hard(2),
      events_active: soft(3),
      captures_month: soft(500),
      imports_month: hard(5),
      import_max_mb: hard(20),
      ai_tokens_day: hard(20000),
      ai_tokens_month: hard(300000),
      mcp_keys: hard(1),
      mcp_calls_minute: hard(30),
      api_calls_minute: hard(120),
      storage_mb: soft(1000),
    },
  },
  {
    code: "growth",
    name: "Growth",
    description: "For a small team.",
    limits: {
      members: hard(10),
      events_active: soft(20),
      captures_month: soft(5000),
      imports_month: hard(50),
      import_max_mb: hard(200),
      ai_tokens_day: hard(100000),
      ai_tokens_month: hard(2000000),
      mcp_keys: hard(3),
      mcp_calls_minute: hard(120),
      api_calls_minute: hard(600),
      storage_mb: soft(10000),
    },
  },
  { code: "custom", name: "Custom", description: "For larger teams, with limits set for your workspace.", limits: {} },
];

export interface ProposedCharge {
  code: string;
  name: string;
  description: string;
  kind: ChargeKind;
}

/** The draft service charges of migration 0029. */
export const PROPOSED_CHARGES: readonly ProposedCharge[] = [
  { code: "onboarding", name: "Workspace onboarding and set-up", description: "We set up your workspace, your first events and your consent notice with you.", kind: "one_time" },
  { code: "history_import", name: "History import service", description: "We import your WhatsApp and mail exports with you and check the people it finds.", kind: "one_time" },
  { code: "booth_kit", name: "Booth kit", description: "A printed QR standee and poster for one event.", kind: "per_event" },
  { code: "team_training", name: "Team training session", description: "A session for your team on capture, review and the Consent Gate.", kind: "one_time" },
  { code: "priority_support", name: "Priority support", description: "Your support requests go to the front of the queue.", kind: "monthly" },
  { code: "custom_import", name: "Custom import format", description: "A reader for an export format your team uses that the App does not read yet.", kind: "one_time" },
];

/** The plan every demo copy gets (Addendum 16.12). It is not for sale, so /pricing never lists it. */
export const DEMO_PLAN_CODE = "demo";

/**
 * OD-F = A: sign-up stays demo-only until the sign-up flag of CR1-R50.5 (phase K) exists, so "Request this plan" writes to
 * the public contact instead of opening /signup. When that flag ships, the page passes its value in place of this constant.
 */
export const SIGNUP_OPEN = false;

// ─── Words ───

export const FINALISING_TEXT = "Pricing is being finalised. Contact us.";
export const GST_TEXT = "excluding GST";
export const NO_CONTACT_TEXT = "The contact address for this site is not set yet. Try the demo in the meantime.";
export const PAYMENT_TEXT = "You receive an invoice; nothing is charged through the App yet.";
const NOT_SET_TEXT = "Agreed with you";

export const LIMIT_LABELS: Record<LimitKey, { label: string; hint: string }> = {
  members: { label: "Team members", hint: "People who can sign in to the workspace." },
  events_active: { label: "Active events", hint: "Events that are open for captures at the same time." },
  captures_month: { label: "Booth captures", hint: "Cards and visitor forms captured each month." },
  imports_month: { label: "Chat and mail imports", hint: "WhatsApp and mail exports uploaded each month." },
  import_max_mb: { label: "Largest import file", hint: "The size of one uploaded export." },
  ai_tokens_day: { label: "AI budget per day", hint: "Tokens are the units AI models count text in. Simulators use none." },
  ai_tokens_month: { label: "AI budget per month", hint: "The same budget, counted over the month." },
  mcp_keys: { label: "MCP keys", hint: "Keys for Kiro or another assistant to read the workspace." },
  mcp_calls_minute: { label: "MCP requests", hint: "Requests an assistant may make each minute." },
  api_calls_minute: { label: "App requests", hint: "Page loads and actions the workspace may make each minute." },
  storage_mb: { label: "Storage", hint: "Chats, mail and card photos kept for the workspace." },
};

const plural = (n: number, one: string, many: string): string => `${groupIndian(String(n))} ${n === 1 ? one : many}`;

/** A limit value in plain words: "2 members", "500 a month", "20 MB per file", "10 GB". */
export function limitValueText(key: LimitKey, value: number): string {
  const n = groupIndian(String(value));
  switch (key) {
    case "members":
      return plural(value, "member", "members");
    case "events_active":
      return plural(value, "event", "events");
    case "captures_month":
    case "imports_month":
      return `${n} a month`;
    case "import_max_mb":
      return `${n} MB per file`;
    case "ai_tokens_day":
      return `${n} tokens a day`;
    case "ai_tokens_month":
      return `${n} tokens a month`;
    case "mcp_keys":
      return plural(value, "key", "keys");
    case "mcp_calls_minute":
    case "api_calls_minute":
      return `${n} a minute`;
    case "storage_mb":
      return value >= 1000 && value % 1000 === 0 ? `${groupIndian(String(value / 1000))} GB` : `${n} MB`;
  }
}

export const MODE_TEXT: Record<LimitMode, string> = { hard: "Stops at the limit", soft: "Counted, never stopped" };

const KIND_TEXT: Record<ChargeKind, string> = { one_time: "one time", monthly: "a month", per_event: "per event" };

// ─── View ───

export type Billing = "monthly" | "yearly";

/** `?billing=yearly` selects yearly prices; anything else is monthly, so a bad link still shows a page. */
export function parseBilling(raw: string | string[] | undefined): Billing {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v === "yearly" ? "yearly" : "monthly";
}

export interface ContactLink {
  text: string;
  href: string;
}

export interface PlanCardView {
  code: string;
  name: string;
  description: string;
  /** The price as shown, or null while pricing is being finalised. */
  price: { amount: string; period: string; note: string | null } | null;
  /** Shown in place of a price: the finalising sentence, or how a per-workspace price is set. */
  priceText: string | null;
  features: string[];
  cta: { text: string; href: string };
}

export interface LimitRowView {
  key: LimitKey;
  label: string;
  hint: string;
  cells: { plan: string; text: string; mode: string | null }[];
}

export interface ChargeView {
  code: string;
  name: string;
  description: string;
  kind: string;
  price: string;
}

export interface FaqView {
  id: string;
  question: string;
  answer: string[];
  list: string[];
}

export interface PricingView {
  state: "published" | "finalising";
  /** True when the views could not be read and the page shows the static proposals. */
  fallback: boolean;
  lede: string;
  /** The finalising notice with the contact, or null when plans are published. */
  notice: { text: string; contact: ContactLink | null; noContact: string | null } | null;
  /** The monthly or yearly switch: plain links, so it works without script. Null while no plan has a price. */
  billing: { current: Billing; options: { billing: Billing; text: string; href: string; current: boolean }[] } | null;
  plans: PlanCardView[];
  limits: { columns: string[]; rows: LimitRowView[]; note: string };
  charges: { finalising: boolean; items: ChargeView[]; note: string };
  faq: FaqView[];
}

export interface PricingInput {
  source: PricingSource;
  billing: Billing;
  /** PUBLIC_CONTACT_EMAIL from config, or null when it is not set. */
  contact: string | null;
  signupOpen: boolean;
}

const rupees = (n: number): string => formatInr(n * 100);

function contactLink(contact: string | null, subject: string): ContactLink | null {
  return contact ? { text: contact, href: `mailto:${contact}?subject=${encodeURIComponent(subject)}` } : null;
}

function requestCta(plan: string, input: PricingInput): { text: string; href: string } {
  if (input.signupOpen) return { text: "Request this plan", href: "/signup" };
  const mail = contactLink(input.contact, `Plan request: ${plan}`);
  return mail ? { text: "Request this plan", href: mail.href } : { text: "Try the demo", href: "/demo" };
}

function publishedCard(p: PublishedPlan, input: PricingInput): PlanCardView {
  const base = { code: p.code, name: p.name, description: p.description, features: p.features, cta: requestCta(p.name, input) };
  const monthly = p.priceMonthlyInr;
  const yearly = p.priceYearlyInr;
  if (monthly === null && yearly === null) {
    return { ...base, price: null, priceText: "Priced for your team. Contact us for a quote." };
  }
  if (input.billing === "yearly" && yearly !== null) {
    const saving = monthly !== null ? monthly * 12 - yearly : 0;
    return { ...base, price: { amount: rupees(yearly), period: "a year", note: saving > 0 ? `Saves ${rupees(saving)} against 12 monthly payments.` : null }, priceText: null };
  }
  if (monthly !== null) {
    return { ...base, price: { amount: rupees(monthly), period: "a month", note: input.billing === "yearly" ? "Billed monthly only." : null }, priceText: null };
  }
  return { ...base, price: { amount: rupees(yearly ?? 0), period: "a year", note: "Billed yearly only." }, priceText: null };
}

function proposedCard(p: ProposedPlan, input: PricingInput): PlanCardView {
  const mail = contactLink(input.contact, `Pricing: ${p.name}`);
  return {
    code: p.code,
    name: p.name,
    description: p.description,
    price: null,
    priceText: FINALISING_TEXT,
    features: [],
    cta: mail ? { text: "Contact us", href: mail.href } : { text: "Try the demo", href: "/demo" },
  };
}

function limitRows(plans: { name: string; limits: PlanLimits }[]): LimitRowView[] {
  return LIMIT_KEYS.filter((key) => plans.some((p) => p.limits[key] !== undefined)).map((key) => ({
    key,
    label: LIMIT_LABELS[key].label,
    hint: LIMIT_LABELS[key].hint,
    cells: plans.map((p) => {
      const l = p.limits[key];
      return l ? { plan: p.name, text: limitValueText(key, l.value), mode: MODE_TEXT[l.mode] } : { plan: p.name, text: NOT_SET_TEXT, mode: null };
    }),
  }));
}

const NEVER_LIMITED: readonly string[] = [
  "the receipt page each person gets",
  "withdrawing agreement, for one purpose or for everything",
  "exporting a person's record",
  "erasing a person's record",
  "the visitor form at your booth",
  "verification of a receipt or an exported ledger",
  "the Consent Gate blocking a draft",
];

function faq(contact: string | null): FaqView[] {
  const write = contact ? `write to ${contact}` : "write to the contact on this page";
  return [
    {
      id: "limits",
      question: "What happens when a workspace reaches a limit?",
      answer: [
        "Limits apply from the day a plan is assigned to your workspace. At 80% of a limit, Today and Admin show a notice.",
        "A hard limit stops the action and says why, when the count resets and what to do. A soft limit lets the action go ahead and counts the extra use for your statement.",
        "Booth captures and storage are soft, so a visitor at your booth is never turned away. The AI budget, imports, import size, members and MCP requests are hard, because they cost money to run.",
      ],
      list: [],
    },
    {
      id: "never",
      question: "What is never limited?",
      answer: ["A person's rights and the safety checks never depend on your plan. No limit ever blocks:"],
      list: [...NEVER_LIMITED],
    },
    { id: "gst", question: "Do prices include GST?", answer: ["Prices exclude GST. GST is added to your invoice."], list: [] },
    {
      id: "payment",
      question: "How do I pay?",
      answer: [PAYMENT_TEXT, "We assign your plan once you agree it with us. Card and online payment come later, before we charge anyone through the App."],
      list: [],
    },
    {
      id: "cancel",
      question: "How do I cancel and take my data with me?",
      answer: [
        `To end your plan, ${write}. Nothing renews by itself, because nothing is charged through the App.`,
        "Before you go, the owner can download the signed ledger export and export any person's record from the Consent page. Each person can also download their own record from their receipt link.",
      ],
      list: [],
    },
  ];
}

export function pricingView(input: PricingInput): PricingView {
  const published = input.source.ok
    ? input.source.plans.filter((p) => p.code !== DEMO_PLAN_CODE).sort((a, b) => a.displayOrder - b.displayOrder || a.code.localeCompare(b.code))
    : [];
  const charges = input.source.ok ? [...input.source.charges].sort((a, b) => a.name.localeCompare(b.name)) : [];
  const finalising = published.length === 0;
  const priced = published.some((p) => p.priceMonthlyInr !== null || p.priceYearlyInr !== null);
  const proposed = PROPOSED_PLANS.filter((p) => p.code !== DEMO_PLAN_CODE);

  const plans = finalising ? proposed.map((p) => proposedCard(p, input)) : published.map((p) => publishedCard(p, input));
  const limitPlans = finalising ? proposed : published;

  return {
    state: finalising ? "finalising" : "published",
    fallback: !input.source.ok,
    lede: finalising
      ? "These are the plans and the limits we propose. Prices come next, in rupees and excluding GST."
      : `Plans differ in how much each workspace can use. Prices are in rupees, ${GST_TEXT}. ${PAYMENT_TEXT}`,
    notice: finalising
      ? { text: FINALISING_TEXT, contact: contactLink(input.contact, "Pricing"), noContact: input.contact ? null : NO_CONTACT_TEXT }
      : null,
    billing:
      finalising || !priced
        ? null
        : {
            current: input.billing,
            options: [
              { billing: "monthly", text: "Monthly", href: "/pricing", current: input.billing === "monthly" },
              { billing: "yearly", text: "Yearly", href: "/pricing?billing=yearly", current: input.billing === "yearly" },
            ],
          },
    plans,
    limits: {
      columns: limitPlans.map((p) => p.name),
      rows: limitRows(limitPlans),
      note: finalising ? "Proposed limits. They may change before prices are published." : "Limits of the published plans.",
    },
    charges:
      charges.length > 0
        ? {
            finalising: false,
            items: charges.map((c) => ({ code: c.code, name: c.name, description: c.description, kind: KIND_TEXT[c.kind], price: `${rupees(c.priceInr)}, ${GST_TEXT}` })),
            note: `Flat prices, ${GST_TEXT}. Added to your invoice only when you ask for them.`,
          }
        : {
            finalising: true,
            items: PROPOSED_CHARGES.map((c) => ({ code: c.code, name: c.name, description: c.description, kind: KIND_TEXT[c.kind], price: "Price being finalised" })),
            note: "Flat prices for services we do with you. They are being finalised.",
          },
    faq: faq(input.contact),
  };
}

// ─── Reading the views ───

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isLimitKey = (v: string): v is LimitKey => (LIMIT_KEYS as readonly string[]).includes(v);
const isChargeKind = (v: unknown): v is ChargeKind => typeof v === "string" && (CHARGE_KINDS as readonly string[]).includes(v);

/** A whole number of rupees from a Postgres integer column, or null. Anything else is refused rather than shown wrong. */
function price(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw new RangeError("a price is not a whole number of rupees");
  return n;
}

function limitsOf(v: unknown): PlanLimits {
  const out: PlanLimits = {};
  if (!isRecord(v)) return out;
  for (const [key, raw] of Object.entries(v)) {
    if (!isLimitKey(key) || !isRecord(raw)) continue;
    const value = typeof raw.value === "string" ? Number(raw.value) : raw.value;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) continue;
    if (raw.mode !== "hard" && raw.mode !== "soft") continue;
    out[key] = { value, mode: raw.mode };
  }
  return out;
}

/** Maps a published_plans row. Unknown limit keys and malformed values are dropped, so a bad row never breaks the page. */
export function planFromRow(r: Record<string, unknown>): PublishedPlan {
  return {
    code: String(r.code),
    version: Number(r.version),
    name: String(r.name),
    description: typeof r.description === "string" ? r.description : "",
    priceMonthlyInr: price(r.price_monthly_inr),
    priceYearlyInr: price(r.price_yearly_inr),
    features: Array.isArray(r.features) ? r.features.filter((f): f is string => typeof f === "string") : [],
    displayOrder: Number(r.display_order) || 0,
    limits: limitsOf(r.limits),
  };
}

/** Maps a published_service_charges row, or null when it is not one the page can show. */
export function chargeFromRow(r: Record<string, unknown>): PublishedCharge | null {
  const p = price(r.price_inr);
  if (p === null || !isChargeKind(r.kind)) return null;
  return { code: String(r.code), name: String(r.name), description: typeof r.description === "string" ? r.description : "", kind: r.kind, priceInr: p };
}
