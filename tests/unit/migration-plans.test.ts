// Migration 0029 read as text (CR-01 task 54.4, pulled forward from 61.1): CR1-R52.4, CR1-R53.6, CR1-R55.1, CR1-R55.3,
// CR1-R56.1, CR1-R57.1, CR1-R58.1, CR1-R58.2, CR1-P5, CR1-P9; Addendum 16.9. The Postgres behaviour is in plans-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check as rls, PLATFORM_TABLES } from "../../scripts/check-migration-rls.ts";
import { check as appendOnly } from "../../scripts/check-append-only.ts";
import { LIMIT_KEYS, PROPOSED_CHARGES, PROPOSED_PLANS } from "../../src/views/pricing.ts";

const raw = readFileSync("db/migrations/0029_plans_billing.sql", "utf8");
const sql = raw.replace(/--[^\n]*/g, "");
const table = (name: string): string => new RegExp(`CREATE TABLE ${name} \\(([\\s\\S]*?)\\n\\);`).exec(sql)?.[1] ?? "";

test("0029 passes the RLS and append-only guards, with its four tables on the platform list", () => {
  assert.deepEqual(rls(raw), []);
  assert.deepEqual(appendOnly(raw), []);
  const created = [...sql.matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(created, ["plans", "plan_limits", "service_charges", "unit_costs"]);
  for (const t of created) assert.ok(PLATFORM_TABLES.has(t as string), t);
  assert.doesNotMatch(sql, /workspace_id|ROW LEVEL SECURITY|SECURITY DEFINER/, "platform tables only, no definer functions");
  for (const t of ["workspace_plans", "workspace_charges", "usage_counters", "plan_requests"]) assert.doesNotMatch(sql, new RegExp(`\\b${t}\\b`), `${t} is phase M`);
});

test("plans: code and version unique, prices in whole rupees, a features list, a display order and a state", () => {
  const plans = table("plans");
  for (const col of [
    "id uuid PRIMARY KEY DEFAULT uuid_v7()",
    "code text NOT NULL",
    "version integer NOT NULL CHECK (version >= 1)",
    "name text NOT NULL",
    "description text NOT NULL DEFAULT ''",
    "price_monthly_inr integer CHECK (price_monthly_inr >= 0)",
    "price_yearly_inr integer CHECK (price_yearly_inr >= 0)",
    "features jsonb NOT NULL DEFAULT '[]'::jsonb",
    "display_order integer NOT NULL DEFAULT 0",
    "state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published', 'retired'))",
    "created_at timestamptz NOT NULL DEFAULT now()",
    "UNIQUE (code, version)",
  ]) {
    assert.ok(plans.includes(col), col);
  }
  const limits = table("plan_limits");
  for (const col of ["plan_id uuid NOT NULL REFERENCES plans (id)", "value bigint NOT NULL CHECK (value >= 0)", "mode text NOT NULL CHECK (mode IN ('hard', 'soft'))", "PRIMARY KEY (plan_id, key)"]) assert.ok(limits.includes(col), col);
  const keys = [...(/key text NOT NULL CHECK \(key IN \(([\s\S]*?)\)\)/.exec(limits)?.[1] ?? "").matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(keys, [...LIMIT_KEYS], "the limit keys of CR1-R56.1, the same as the view model");
});

test("service_charges and unit_costs have the columns of Addendum 16.6 and 16.7", () => {
  const charges = table("service_charges");
  for (const col of ["code text NOT NULL UNIQUE", "name text NOT NULL", "description text NOT NULL DEFAULT ''", "kind text NOT NULL CHECK (kind IN ('one_time', 'monthly', 'per_event'))", "price_inr integer CHECK (price_inr >= 0)", "state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published', 'retired'))", "CHECK (state <> 'published' OR price_inr IS NOT NULL)"]) {
    assert.ok(charges.includes(col), col);
  }
  const costs = table("unit_costs");
  for (const col of ["key text NOT NULL", "model text", "value numeric(14, 4) NOT NULL CHECK (value >= 0)", "effective_from date NOT NULL", "UNIQUE NULLS NOT DISTINCT (key, model, effective_from)"]) assert.ok(costs.includes(col), col);
});

test("ap_ops is the only writer: NOLOGIN, no BYPASSRLS, no DELETE, and no grant on any workspace table", () => {
  assert.match(sql, /CREATE ROLE ap_ops NOLOGIN NOBYPASSRLS;/);
  assert.match(sql, /REVOKE ALL ON plans, plan_limits, service_charges, unit_costs FROM PUBLIC;/);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE ON plans, plan_limits, service_charges, unit_costs TO ap_ops;/);
  const grants = [...sql.matchAll(/GRANT ([^;]*?) ON ([^;]*?) TO ([^;]*?);/g)].map((m) => ({ what: m[1], on: m[2], to: m[3] }));
  for (const g of grants.filter((x) => /ap_ops/.test(x.to))) {
    assert.doesNotMatch(g.what, /DELETE|TRUNCATE|ALL/, "no delete: a plan is retired");
    if (!/^SCHEMA /.test(g.on)) for (const t of g.on.split(",").map((s) => s.trim())) assert.ok(PLATFORM_TABLES.has(t), `ap_ops granted on ${t}`);
  }
  for (const g of grants.filter((x) => /ap_app|ap_web_login/.test(x.to))) {
    assert.equal(g.what, "SELECT");
    assert.equal(g.on, "published_plans, published_service_charges", "the Web roles read the two views only");
  }
});

test("the views show only published rows: the newest published version per code with its limits, and published charges", () => {
  const plans = /CREATE VIEW published_plans WITH \(security_barrier = true\) AS([\s\S]*?);/.exec(sql)?.[1] ?? "";
  assert.match(plans, /SELECT DISTINCT ON \(code\)[\s\S]*FROM plans\s+WHERE state = 'published'\s+ORDER BY code, version DESC/);
  assert.match(plans, /jsonb_object_agg\(l\.key, jsonb_build_object\('value', l\.value, 'mode', l\.mode\)\) FROM plan_limits l WHERE l\.plan_id = p\.id/);
  assert.match(plans, /\) AS limits/);
  for (const col of ["code", "version", "name", "description", "price_monthly_inr", "price_yearly_inr", "features", "display_order"]) assert.match(plans, new RegExp(`p\\.${col}\\b`), col);
  const charges = /CREATE VIEW published_service_charges WITH \(security_barrier = true\) AS([\s\S]*?);/.exec(sql)?.[1] ?? "";
  assert.match(charges, /SELECT id, code, name, description, kind, price_inr\s+FROM service_charges\s+WHERE state = 'published'/);
  assert.match(sql, /REVOKE ALL ON published_plans, published_service_charges FROM PUBLIC;/);
  assert.match(sql, /GRANT SELECT ON published_plans, published_service_charges TO ap_app, ap_web_login;/);
});

test("the seed: four draft plans and six draft charges, no prices, the limits of the static fallback", () => {
  const planRows = [...sql.matchAll(/\('(\w+)', 1, '([^']+)', '([^']*)',\s*'\[[^\]]*\]'::jsonb, (\d+), 'draft'\)/g)];
  assert.deepEqual(planRows.map((m) => [m[1], m[2], m[3]]), PROPOSED_PLANS.map((p) => [p.code, p.name, p.description]));
  assert.doesNotMatch(/INSERT INTO plans \(([^)]*)\)/.exec(sql)?.[1] ?? "", /price/, "no prices are seeded");
  const limitRows = [...sql.matchAll(/\('(\w+)', '(\w+)', (\d+), '(hard|soft)'\)/g)].map((m) => `${m[1]}.${m[2]}=${m[3]}:${m[4]}`).sort();
  const expected = PROPOSED_PLANS.flatMap((p) => Object.entries(p.limits).map(([k, l]) => `${p.code}.${k}=${l.value}:${l.mode}`)).sort();
  assert.deepEqual(limitRows, expected);
  const chargeRows = [...sql.matchAll(/\('(\w+)', '([^']+)', '([^']+)', '(one_time|monthly|per_event)', 'draft'\)/g)];
  assert.deepEqual(chargeRows.map((m) => ({ code: m[1], name: m[2], description: m[3], kind: m[4] })), [...PROPOSED_CHARGES]);
  assert.doesNotMatch(/INSERT INTO service_charges \(([^)]*)\)/.exec(sql)?.[1] ?? "", /price/);
});
