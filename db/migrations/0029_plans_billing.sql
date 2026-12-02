-- 0029: plans, plan limits, service charges and unit costs, with the two public pricing views (CR-01 task 54.4, the plan-table
-- part of task 61.1 pulled forward; CR1-R52.4, CR1-R52.5, CR1-R55.1, CR1-R55.3, CR1-R56.1, CR1-R56.7, CR1-R56.8, CR1-R57.1,
-- CR1-R58.1, CR1-R58.2, CR1-P5, OD-X = A, OD-Y = A, OD-Z = A; Addendum 16.4 to 16.7, 16.9, 16.12). Forward-only.
--   * Platform tables. plans, plan_limits, service_charges and unit_costs describe the service, not a workspace: they have no
--     workspace_id and no row-level security, and are listed in PLATFORM_TABLES in scripts/check-migration-rls.ts. They hold
--     no personal data.
--   * ap_ops (NOLOGIN, NOBYPASSRLS) is the operator role of the console (phase L). It is the only role that may write these
--     tables (SELECT, INSERT, UPDATE; no DELETE: a plan is retired, never removed). It gets no grant on any workspace table.
--   * published_plans: the newest published version of each plan code, with its limits as a JSON object
--     { key: { value, mode } }. published_service_charges: the published charges. Both are security barrier views owned by
--     ap_migrator, and SELECT on them is the only grant ap_app and ap_web_login get here, so the Web process (DATABASE_URL, role
--     ap_app) reads published prices and never a draft. /pricing reads them and nothing else (CR1-P5).
--   * Seed (CR1-R55.3, CR1-R58.2): the Demo, Starter, Growth and Custom plans and six service charges, all drafts with no
--     price, because operators set prices (OD-Y = A). While nothing is published, /pricing shows "Pricing is being finalised".
--     Limits: Starter and Growth take the values of Addendum 16.4 and Demo those of 16.12. Where 16.4 gives no number (the AI
--     budget is "low" or "higher"; the MCP and API rates and storage are not named) the values below are proposals for
--     operators to change. Modes follow OD-Z = A: hard for ai_tokens_day, imports_month, import_max_mb, members and
--     mcp_calls_minute, soft for captures_month and storage_mb. The four keys OD-Z does not name are hard where they guard
--     cost or a rate (ai_tokens_month, mcp_keys, api_calls_minute) and soft for events_active, so an event can always be
--     added at a booth. Every Demo key is soft except ai_tokens_day, which also stays capped by AI_DAILY_TOKEN_BUDGET
--     (CR1-R56.8). Demo import_max_mb is the server upload limit (200 MB, CR-D06). Custom has no seeded limits: they are set
--     per workspace. src/views/pricing.ts keeps the same names and limits as its static fallback (checked by
--     tests/unit/plans-pg.test.ts).
--   * Not here (phase M): workspace_plans, workspace_charges, usage_counters, plan_requests and the ai_usage columns.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ap_ops') THEN
    CREATE ROLE ap_ops NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO ap_ops;

SET ROLE ap_migrator;

CREATE TABLE plans (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{1,31}$'),
  version integer NOT NULL CHECK (version >= 1),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  price_monthly_inr integer CHECK (price_monthly_inr >= 0),
  price_yearly_inr integer CHECK (price_yearly_inr >= 0),
  features jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(features) = 'array' AND NOT jsonb_path_exists(features, '$[*] ? (@.type() != "string")')),
  display_order integer NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published', 'retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (code, version)
);

CREATE TABLE plan_limits (
  plan_id uuid NOT NULL REFERENCES plans (id),
  key text NOT NULL CHECK (key IN (
    'members', 'events_active', 'captures_month', 'imports_month', 'import_max_mb',
    'ai_tokens_day', 'ai_tokens_month', 'mcp_keys', 'mcp_calls_minute', 'api_calls_minute', 'storage_mb'
  )),
  value bigint NOT NULL CHECK (value >= 0),
  mode text NOT NULL CHECK (mode IN ('hard', 'soft')),
  PRIMARY KEY (plan_id, key)
);

CREATE TABLE service_charges (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]{1,31}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 300),
  kind text NOT NULL CHECK (kind IN ('one_time', 'monthly', 'per_event')),
  price_inr integer CHECK (price_inr >= 0),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published', 'retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- A charge is published with its price; only a draft may have none.
  CHECK (state <> 'published' OR price_inr IS NOT NULL)
);

CREATE TABLE unit_costs (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,63}$'),
  model text CHECK (model IS NULL OR length(model) BETWEEN 1 AND 200),
  value numeric(14, 4) NOT NULL CHECK (value >= 0),
  effective_from date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (key, model, effective_from)
);

REVOKE ALL ON plans, plan_limits, service_charges, unit_costs FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON plans, plan_limits, service_charges, unit_costs TO ap_ops;

CREATE VIEW published_plans WITH (security_barrier = true) AS
  SELECT p.id, p.code, p.version, p.name, p.description, p.price_monthly_inr, p.price_yearly_inr, p.features, p.display_order,
    coalesce(
      (SELECT jsonb_object_agg(l.key, jsonb_build_object('value', l.value, 'mode', l.mode)) FROM plan_limits l WHERE l.plan_id = p.id),
      '{}'::jsonb
    ) AS limits
  FROM (
    SELECT DISTINCT ON (code) id, code, version, name, description, price_monthly_inr, price_yearly_inr, features, display_order
    FROM plans
    WHERE state = 'published'
    ORDER BY code, version DESC
  ) p;

CREATE VIEW published_service_charges WITH (security_barrier = true) AS
  SELECT id, code, name, description, kind, price_inr
  FROM service_charges
  WHERE state = 'published';

REVOKE ALL ON published_plans, published_service_charges FROM PUBLIC;
GRANT SELECT ON published_plans, published_service_charges TO ap_app, ap_web_login;

-- ─── Seed: drafts with no price ───

INSERT INTO plans (code, version, name, description, features, display_order, state) VALUES
  ('demo', 1, 'Demo', 'For judges and reviewers. Every demo copy gets this plan when it is made.',
    '["A private copy of a sample business for 24 hours", "Sample data only, with the AI simulated", "Use is counted, never refused"]'::jsonb, 0, 'draft'),
  ('starter', 1, 'Starter', 'For one person at a few events.',
    '["Expo Mode capture with an offline queue", "WhatsApp and mail export imports", "Consent Gate, signed receipts and the ledger", "Pipeline, revival and the approval desk"]'::jsonb, 1, 'draft'),
  ('growth', 1, 'Growth', 'For a small team.',
    '["Everything in Starter", "Up to 10 members with owner and staff roles", "MCP access for Kiro and other clients", "A higher AI budget for imports and card reading"]'::jsonb, 2, 'draft'),
  ('custom', 1, 'Custom', 'For larger teams, with limits set for your workspace.',
    '["Everything in Growth", "Limits set for your team", "Import formats and onboarding agreed with you"]'::jsonb, 3, 'draft');

INSERT INTO plan_limits (plan_id, key, value, mode)
SELECT p.id, v.key, v.value, v.mode
FROM (VALUES
  ('demo', 'members', 10, 'soft'),
  ('demo', 'events_active', 50, 'soft'),
  ('demo', 'captures_month', 5000, 'soft'),
  ('demo', 'imports_month', 200, 'soft'),
  ('demo', 'import_max_mb', 200, 'soft'),
  ('demo', 'ai_tokens_day', 100000, 'hard'),
  ('demo', 'ai_tokens_month', 3100000, 'soft'),
  ('demo', 'mcp_keys', 5, 'soft'),
  ('demo', 'mcp_calls_minute', 300, 'soft'),
  ('demo', 'api_calls_minute', 1200, 'soft'),
  ('demo', 'storage_mb', 1000, 'soft'),
  ('starter', 'members', 2, 'hard'),
  ('starter', 'events_active', 3, 'soft'),
  ('starter', 'captures_month', 500, 'soft'),
  ('starter', 'imports_month', 5, 'hard'),
  ('starter', 'import_max_mb', 20, 'hard'),
  ('starter', 'ai_tokens_day', 20000, 'hard'),
  ('starter', 'ai_tokens_month', 300000, 'hard'),
  ('starter', 'mcp_keys', 1, 'hard'),
  ('starter', 'mcp_calls_minute', 30, 'hard'),
  ('starter', 'api_calls_minute', 120, 'hard'),
  ('starter', 'storage_mb', 1000, 'soft'),
  ('growth', 'members', 10, 'hard'),
  ('growth', 'events_active', 20, 'soft'),
  ('growth', 'captures_month', 5000, 'soft'),
  ('growth', 'imports_month', 50, 'hard'),
  ('growth', 'import_max_mb', 200, 'hard'),
  ('growth', 'ai_tokens_day', 100000, 'hard'),
  ('growth', 'ai_tokens_month', 2000000, 'hard'),
  ('growth', 'mcp_keys', 3, 'hard'),
  ('growth', 'mcp_calls_minute', 120, 'hard'),
  ('growth', 'api_calls_minute', 600, 'hard'),
  ('growth', 'storage_mb', 10000, 'soft')
) AS v (code, key, value, mode)
JOIN plans p ON p.code = v.code AND p.version = 1;

INSERT INTO service_charges (code, name, description, kind, state) VALUES
  ('onboarding', 'Workspace onboarding and set-up', 'We set up your workspace, your first events and your consent notice with you.', 'one_time', 'draft'),
  ('history_import', 'History import service', 'We import your WhatsApp and mail exports with you and check the people it finds.', 'one_time', 'draft'),
  ('booth_kit', 'Booth kit', 'A printed QR standee and poster for one event.', 'per_event', 'draft'),
  ('team_training', 'Team training session', 'A session for your team on capture, review and the Consent Gate.', 'one_time', 'draft'),
  ('priority_support', 'Priority support', 'Your support requests go to the front of the queue.', 'monthly', 'draft'),
  ('custom_import', 'Custom import format', 'A reader for an export format your team uses that the App does not read yet.', 'one_time', 'draft');

RESET ROLE;
