// /pricing view model (CR-01 task 54.4): CR1-R52.4, CR1-R52.5, CR1-R52.7, CR1-R55.3, CR1-R56.6, CR1-R56.7, CR1-R56.8, CR1-R58.2,
// CR1-P5, OD-X = A, OD-Z = A, OD-F; Addendum 16.4, 16.5, 16.7, 16.8 and 16.12.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FINALISING_TEXT,
  LIMIT_KEYS,
  NO_CONTACT_TEXT,
  PAYMENT_TEXT,
  PROPOSED_CHARGES,
  PROPOSED_PLANS,
  SIGNUP_OPEN_DEFAULT,
  chargeFromRow,
  limitValueText,
  parseBilling,
  planFromRow,
  pricingView,
  type PricingInput,
  type PublishedPlan,
} from "../../src/views/pricing.ts";
import { checkText } from "../../scripts/check-copy.ts";

const CONTACT = "sales@example.com";
const none: PricingInput = { source: { ok: true, plans: [], charges: [] }, billing: "monthly", contact: CONTACT, signupOpen: false };

const starter: PublishedPlan = {
  code: "starter",
  version: 2,
  name: "Starter",
  description: "For one person at a few events.",
  priceMonthlyInr: 1499,
  priceYearlyInr: 14990,
  features: ["Expo Mode capture with an offline queue"],
  displayOrder: 1,
  limits: { members: { value: 2, mode: "hard" }, captures_month: { value: 500, mode: "soft" } },
};

test("with no plan published: the plan names and proposed limits, 'Pricing is being finalised. Contact us.' and the contact", () => {
  const v = pricingView(none);
  assert.equal(v.state, "finalising");
  assert.equal(v.fallback, false);
  assert.equal(FINALISING_TEXT, "Pricing is being finalised. Contact us.");
  assert.deepEqual(v.notice, { text: FINALISING_TEXT, contact: { text: CONTACT, href: "mailto:sales@example.com?subject=Pricing" }, noContact: null });
  assert.deepEqual(v.plans.map((p) => p.name), ["Starter", "Growth", "Custom"], "the Demo plan is never offered");
  for (const p of v.plans) {
    assert.equal(p.price, null);
    assert.equal(p.priceText, FINALISING_TEXT);
    assert.deepEqual(p.cta, { text: "Contact us", href: `mailto:${CONTACT}?subject=${encodeURIComponent(`Pricing: ${p.name}`)}` });
  }
  assert.equal(v.billing, null, "no switch while there is no price");
  assert.deepEqual(v.limits.columns, ["Starter", "Growth", "Custom"]);
  assert.equal(v.limits.rows.length, LIMIT_KEYS.length);
  const members = v.limits.rows.find((r) => r.key === "members");
  assert.deepEqual(members?.cells.map((c) => [c.text, c.mode]), [["2 members", "Stops at the limit"], ["10 members", "Stops at the limit"], ["Agreed with you", null]]);
  const captures = v.limits.rows.find((r) => r.key === "captures_month");
  assert.deepEqual(captures?.cells.map((c) => c.text), ["500 a month", "5,000 a month", "Agreed with you"]);
  assert.equal(captures?.cells[0]?.mode, "Counted, never stopped");
  assert.match(v.limits.note, /^Proposed limits/);
  assert.equal(v.charges.finalising, true);
  assert.deepEqual(v.charges.items.map((c) => c.name), PROPOSED_CHARGES.map((c) => c.name));
  assert.ok(v.charges.items.every((c) => c.price === "Price being finalised"));
});

test("when the database cannot be reached: the same finalising state from the static fallback, never an error (CR1-P5)", () => {
  const down = pricingView({ ...none, source: { ok: false } });
  const empty = pricingView(none);
  assert.equal(down.fallback, true);
  assert.deepEqual({ ...down, fallback: false }, empty);
});

test("without a contact in config the page says so and offers the demo", () => {
  const v = pricingView({ ...none, contact: null });
  assert.deepEqual(v.notice, { text: FINALISING_TEXT, contact: null, noContact: NO_CONTACT_TEXT });
  for (const p of v.plans) assert.deepEqual(p.cta, { text: "Try the demo", href: "/demo" });
  assert.match(v.faq.find((f) => f.id === "cancel")?.answer[0] ?? "", /write to the contact on this page/);
});

test("a published plan shows its monthly price excluding GST, its features, and 'Request this plan' to the contact", () => {
  const v = pricingView({ ...none, source: { ok: true, plans: [starter], charges: [] } });
  assert.equal(v.state, "published");
  assert.equal(v.notice, null);
  const card = v.plans[0];
  assert.deepEqual(card?.price, { amount: "₹1,499", period: "a month", note: null });
  assert.deepEqual(card?.features, starter.features);
  assert.deepEqual(card?.cta, { text: "Request this plan", href: `mailto:${CONTACT}?subject=${encodeURIComponent("Plan request: Starter")}` });
  assert.deepEqual(v.billing?.options.map((o) => [o.text, o.href, o.current]), [["Monthly", "/pricing", true], ["Yearly", "/pricing?billing=yearly", false]]);
  assert.deepEqual(v.limits.columns, ["Starter"]);
  assert.deepEqual(v.limits.rows.map((r) => r.key), ["members", "captures_month"], "only the keys a plan has");
  assert.match(v.lede, /excluding GST/);
  assert.match(v.lede, /You receive an invoice; nothing is charged through the App yet\./);
});

test("yearly billing shows the yearly price and the saving against 12 monthly payments", () => {
  const v = pricingView({ ...none, billing: "yearly", source: { ok: true, plans: [starter], charges: [] } });
  assert.deepEqual(v.plans[0]?.price, { amount: "₹14,990", period: "a year", note: "Saves ₹2,998 against 12 monthly payments." });
  assert.deepEqual(v.billing?.options.map((o) => o.current), [false, true]);
  const noSaving = pricingView({ ...none, billing: "yearly", source: { ok: true, plans: [{ ...starter, priceYearlyInr: 17988 }], charges: [] } });
  assert.equal(noSaving.plans[0]?.price?.note, null);
  const monthlyOnly = pricingView({ ...none, billing: "yearly", source: { ok: true, plans: [{ ...starter, priceYearlyInr: null }], charges: [] } });
  assert.deepEqual(monthlyOnly.plans[0]?.price, { amount: "₹1,499", period: "a month", note: "Billed monthly only." });
  const yearlyOnly = pricingView({ ...none, source: { ok: true, plans: [{ ...starter, priceMonthlyInr: null }], charges: [] } });
  assert.deepEqual(yearlyOnly.plans[0]?.price, { amount: "₹14,990", period: "a year", note: "Billed yearly only." });
});

test("a plan with no price is priced per team; the Demo plan is never listed; plans follow the display order", () => {
  const custom: PublishedPlan = { ...starter, code: "custom", name: "Custom", priceMonthlyInr: null, priceYearlyInr: null, displayOrder: 3, limits: {} };
  const demo: PublishedPlan = { ...starter, code: "demo", name: "Demo", displayOrder: 0 };
  const growth: PublishedPlan = { ...starter, code: "growth", name: "Growth", displayOrder: 2 };
  const v = pricingView({ ...none, source: { ok: true, plans: [custom, demo, growth, starter], charges: [] } });
  assert.deepEqual(v.plans.map((p) => p.code), ["starter", "growth", "custom"]);
  assert.equal(v.plans[2]?.price, null);
  assert.equal(v.plans[2]?.priceText, "Priced for your team. Contact us for a quote.");
  assert.ok(v.billing, "the switch shows when any plan has a price");
  const onlyCustom = pricingView({ ...none, source: { ok: true, plans: [custom], charges: [] } });
  assert.equal(onlyCustom.billing, null);
});

test("'Request this plan' opens /signup only when sign-up is open; with OD-F = A it is closed", () => {
  assert.equal(SIGNUP_OPEN_DEFAULT, false);
  const open = pricingView({ ...none, signupOpen: true, source: { ok: true, plans: [starter], charges: [] } });
  assert.deepEqual(open.plans[0]?.cta, { text: "Request this plan", href: "/signup" });
  const noContact = pricingView({ ...none, contact: null, source: { ok: true, plans: [starter], charges: [] } });
  assert.deepEqual(noContact.plans[0]?.cta, { text: "Try the demo", href: "/demo" });
});

test("published service charges show their flat price excluding GST and their kind", () => {
  const charge = { code: "booth_kit", name: "Booth kit", description: "A printed QR standee and poster for one event.", kind: "per_event" as const, priceInr: 2500 };
  const v = pricingView({ ...none, source: { ok: true, plans: [], charges: [charge, { ...charge, code: "a", name: "A charge", kind: "monthly" as const, priceInr: 100000 }] } });
  assert.equal(v.charges.finalising, false);
  assert.deepEqual(v.charges.items.map((c) => [c.name, c.kind, c.price]), [["A charge", "a month", "₹1,00,000, excluding GST"], ["Booth kit", "per event", "₹2,500, excluding GST"]]);
  assert.match(v.charges.note, /excluding GST/);
});

test("the FAQ: limits (hard and soft), what is never limited, GST, payment per OD-X = A, cancel and export", () => {
  const faq = pricingView(none).faq;
  assert.deepEqual(faq.map((f) => f.id), ["limits", "never", "gst", "payment", "cancel"]);
  const text = (id: string) => faq.find((f) => f.id === id)?.answer.join(" ") ?? "";
  assert.match(text("limits"), /A hard limit stops the action and says why, when the count resets and what to do\. A soft limit lets the action go ahead/);
  assert.match(text("limits"), /Booth captures and storage are soft/);
  assert.match(text("limits"), /80%/);
  const never = faq.find((f) => f.id === "never")?.list.join("; ") ?? "";
  for (const item of ["receipt page", "withdrawing", "exporting", "erasing", "visitor form", "verification", "Consent Gate"]) assert.match(never, new RegExp(item), item);
  assert.match(text("gst"), /^Prices exclude GST\./);
  assert.equal(PAYMENT_TEXT, "You receive an invoice; nothing is charged through the App yet.");
  assert.match(text("payment"), /^You receive an invoice; nothing is charged through the App yet\./);
  assert.match(text("cancel"), new RegExp(`write to ${CONTACT.replace(".", "\\.")}`));
  assert.match(text("cancel"), /ledger export/);
});

test("the billing period reads only ?billing=yearly; anything else is monthly", () => {
  assert.equal(parseBilling("yearly"), "yearly");
  assert.equal(parseBilling(["yearly", "monthly"]), "yearly");
  for (const v of [undefined, "", "monthly", "YEARLY", "annual", ["x"]]) assert.equal(parseBilling(v), "monthly", String(v));
});

test("limit values in plain words", () => {
  assert.equal(limitValueText("members", 1), "1 member");
  assert.equal(limitValueText("events_active", 3), "3 events");
  assert.equal(limitValueText("import_max_mb", 20), "20 MB per file");
  assert.equal(limitValueText("ai_tokens_month", 3100000), "31,00,000 tokens a month");
  assert.equal(limitValueText("mcp_keys", 1), "1 key");
  assert.equal(limitValueText("api_calls_minute", 1200), "1,200 a minute");
  assert.equal(limitValueText("storage_mb", 10000), "10 GB");
  assert.equal(limitValueText("storage_mb", 1500), "1,500 MB");
});

test("the proposed plans follow Addendum 16.4 and 16.12, with the OD-Z = A modes", () => {
  assert.deepEqual(PROPOSED_PLANS.map((p) => p.name), ["Demo", "Starter", "Growth", "Custom"]);
  const plan = (code: string) => PROPOSED_PLANS.find((p) => p.code === code)?.limits ?? {};
  const values = (code: string) => Object.fromEntries(Object.entries(plan(code)).map(([k, l]) => [k, l.value]));
  assert.deepEqual(
    { members: 2, events_active: 3, captures_month: 500, imports_month: 5, import_max_mb: 20, mcp_keys: 1 },
    Object.fromEntries(Object.entries(values("starter")).filter(([k]) => ["members", "events_active", "captures_month", "imports_month", "import_max_mb", "mcp_keys"].includes(k))),
  );
  assert.deepEqual(
    { members: 10, events_active: 20, captures_month: 5000, imports_month: 50, import_max_mb: 200, mcp_keys: 3 },
    Object.fromEntries(Object.entries(values("growth")).filter(([k]) => ["members", "events_active", "captures_month", "imports_month", "import_max_mb", "mcp_keys"].includes(k))),
  );
  assert.ok(plan("starter").ai_tokens_day && plan("growth").ai_tokens_day && (plan("starter").ai_tokens_day?.value ?? 0) < (plan("growth").ai_tokens_day?.value ?? 0), "a low and a higher AI budget");
  for (const code of ["starter", "growth"]) {
    for (const k of ["ai_tokens_day", "imports_month", "import_max_mb", "members", "mcp_calls_minute"] as const) assert.equal(plan(code)[k]?.mode, "hard", `${code} ${k}`);
    for (const k of ["captures_month", "storage_mb"] as const) assert.equal(plan(code)[k]?.mode, "soft", `${code} ${k}`);
  }
  // 16.12: every Demo key is soft except ai_tokens_day; the values of its table.
  const demo = plan("demo");
  assert.deepEqual(Object.keys(demo).sort(), [...LIMIT_KEYS].sort());
  for (const [k, l] of Object.entries(demo)) assert.equal(l.mode, k === "ai_tokens_day" ? "hard" : "soft", k);
  assert.deepEqual(
    { members: 10, events_active: 50, captures_month: 5000, imports_month: 200, import_max_mb: 200, mcp_keys: 5, mcp_calls_minute: 300, api_calls_minute: 1200, storage_mb: 1000 },
    Object.fromEntries(Object.entries(values("demo")).filter(([k]) => !k.startsWith("ai_"))),
  );
  assert.deepEqual(plan("custom"), {});
  assert.deepEqual(PROPOSED_CHARGES.map((c) => c.code), ["onboarding", "history_import", "booth_kit", "team_training", "priority_support", "custom_import"]);
});

test("rows from the views are mapped strictly: bad limits are dropped, a bad price is refused", () => {
  const plan = planFromRow({
    code: "starter",
    version: 3,
    name: "Starter",
    description: "x",
    price_monthly_inr: 1499,
    price_yearly_inr: null,
    features: ["a", 2, "b"],
    display_order: 1,
    limits: { members: { value: 2, mode: "hard" }, storage_mb: { value: "1000", mode: "soft" }, nope: { value: 1, mode: "hard" }, imports_month: { value: -1, mode: "hard" }, mcp_keys: { value: 1, mode: "maybe" } },
  });
  assert.deepEqual(plan, {
    code: "starter",
    version: 3,
    name: "Starter",
    description: "x",
    priceMonthlyInr: 1499,
    priceYearlyInr: null,
    features: ["a", "b"],
    displayOrder: 1,
    limits: { members: { value: 2, mode: "hard" }, storage_mb: { value: 1000, mode: "soft" } },
  });
  assert.throws(() => planFromRow({ code: "x", version: 1, name: "X", price_monthly_inr: 1.5 }), RangeError);
  assert.deepEqual(chargeFromRow({ code: "kit", name: "Kit", description: null, kind: "per_event", price_inr: 2500 }), { code: "kit", name: "Kit", description: "", kind: "per_event", priceInr: 2500 });
  assert.equal(chargeFromRow({ code: "kit", name: "Kit", kind: "weekly", price_inr: 2500 }), null);
  assert.equal(chargeFromRow({ code: "kit", name: "Kit", kind: "one_time", price_inr: null }), null);
});

test("the pricing copy passes the copy check and claims no compliance (CR1-R52.7)", () => {
  const v = pricingView(none);
  const all = [v.lede, v.notice?.text, v.limits.note, v.charges.note, ...v.plans.flatMap((p) => [p.name, p.description, p.priceText]), ...v.faq.flatMap((f) => [f.question, ...f.answer, ...f.list]), ...v.charges.items.flatMap((c) => [c.name, c.description])].join("\n");
  assert.deepEqual(checkText("app/pricing/page.tsx", all), []);
  assert.doesNotMatch(all, /complian|certif|!/i);
});
