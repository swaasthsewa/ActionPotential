-- 0036: workspace plans, service charges on a workspace, usage counters and plan requests, with the operator functions that
-- write them (CR-01 tasks 61.1 and 63.1; CR1-R55.2, CR1-R55.4, CR1-R56.1, CR1-R56.2, CR1-R56.5, CR1-R56.8, CR1-R57.1,
-- CR1-R57.2, CR1-R58.3, CR1-R59.2, CR1-P9, CR1-P11, CR1-P12; Addendum 16.4, 16.5, 16.7, 16.9, 16.12). Forward-only.
-- design.md calls the plan migration 0030; plans, plan_limits, service_charges and unit_costs came in 0029, and this file adds
-- the workspace side.
--   * Plan versions (CR1-R55.2). A plan is one row per (code, version) in plans. A draft may be edited; a published or retired
--     version may not: plans_version_guard refuses any change to its code, version, name, description, prices, features or
--     created_at, and lets its state move only published -> retired. display_order may change on any version, because it is
--     the order of the pricing page, not part of what a workspace bought. plan_limits_draft_only refuses to insert, change or
--     remove a limit of a version that is not a draft. Editing a published plan therefore means a new draft version
--     (version + 1, the same code), at most one draft per code (plans_one_draft_per_code). A workspace keeps the version it was
--     given until an operator assigns another.
--   * The Demo plan is published here (version 1, no price), so a demo copy can be given it (CR1-R56.8). Its limits are those
--     of Addendum 16.12 as seeded in 0029, every key soft except ai_tokens_day. /pricing never lists it (src/views/pricing.ts
--     drops the demo code). Starter, Growth and Custom stay drafts until an operator prices and publishes them (OD-Y = A).
--   * workspace_plans (tenant table): one row per plan a workspace has had. The row in use has ended_at NULL, at most one per
--     workspace (workspace_plans_current_idx); assigning another plan closes it and opens a new one, so the history stays.
--     The row copies what the workspace needs from the version it was given (code, version, name, prices and the limits as
--     { key: { value, mode } }, the shape of published_plans.limits): the version is immutable, so the copy cannot drift, and
--     the Web role reads its plan without any grant on the platform tables. assigned_by is the operator, or NULL when the App
--     gave the plan (a demo copy). A key the plan does not list is not limited.
--     A workspace with no row (every workspace made before this migration, and a demo copy made while no Demo version is
--     published) is not limited by any plan key; the AI Gateway's AI_DAILY_TOKEN_BUDGET still caps its daily tokens. So
--     existing workspaces keep working until an operator assigns them a plan.
--   * workspace_charges (tenant table, CR1-R58.3): a service charge added to a workspace by an operator, with the catalogue's
--     code, name, kind and price copied at that moment (whole rupees, excluding GST), the quantity and an optional note. A
--     later change to the catalogue does not touch it. A charge belongs to the month (UTC) it was added in; a monthly charge
--     is added again each month (OD-X = A: billing is manual).
--   * usage_counters (tenant table, CR1-R56.2, CR1-P11): one row per workspace, UTC month (its first day) and limit key.
--     For the month keys (captures_month, imports_month, ai_tokens_month) value is the month's count, incremented by the App
--     in the same transaction as the counted action (src/platform/limits/pg-store.ts), and overage is how much of that count
--     went past a soft limit. For the other keys a row is written only when a soft limit is passed: value is the highest level
--     seen that month and overage the largest excess, for the statement. Minute keys are never stored (the per-process
--     limiters count them), and ai_tokens_day is the AI Gateway's ai_usage row. ap_app may read, insert and update.
--   * plan_requests (tenant table, CR1-R59.2): "Request a plan change" by a workspace owner (requested_by is the member id,
--     never an email). ap_app may read and insert (with an audit_log row, written by the App). Only ops_close_plan_request
--     closes one: open -> done or declined, once, with the operator's note.
--   * unit_costs (CR1-R57.1) gains the sharing rule of the fixed monthly cost. The keys are fixed: ai_input_per_1k_tokens and
--     ai_output_per_1k_tokens (per model id, which is then required), storage_per_gb_month, and fixed_monthly (the whole
--     monthly cost of the stack, with sharing 'even' per active workspace or 'usage' by usage share). Each value is in rupees
--     with an effective date; a new rate is a new row.
--   * CR1-R57.2 is already met: ai_usage_calls (0031) records purpose, model, input and output tokens. Storage is measured by
--     ops_storage_bytes (0035), extended below to the new tables.
--   * ap_ops still has no grant on any workspace table. It writes these through definer functions owned by ap_ops_definer
--     (as in 0035: SECURITY DEFINER, SET search_path = pg_catalog, public, revoked from PUBLIC, EXECUTE for ap_ops only), and
--     each writing function inserts exactly one ops_audit row (CR1-P12). Free text (a charge note, an operator note) stays in
--     the workspace row; the audit row says only whether there was one, so no person's data can reach ops_audit.
--       ops_assign_plan(workspace, plan, operator)   plan is a version id, or a code for its newest published version.
--                                                     Only a published version; the same version again is refused.
--       ops_add_charge(workspace, code, qty, note, operator)   only a published charge; the price is copied.
--       ops_close_plan_request(id, status, note, operator)     status done or declined; only an open request.
--       ops_plan_requests(status)      the requests (all when status is NULL), with the workspace name, no person field.
--       ops_workspace_charges(month)   the charges added in the UTC month, with their total.
--       ops_usage_counters(month)      the usage_counters rows of the month, with their overage.
--       ops_workspace_summary()        replaced: the plan code, version and monthly price now come from workspace_plans.
--     ops_usage(month) is unchanged: it measures from the source rows (members, events, keys, captures, imports, tokens), which
--     is true for every month, also before the counters existed and for actions task 63.2 has not wired to the counters yet.
--     The counters, and their overage, are read with ops_usage_counters.
--     A refusal raises with a reason code in the HINT (not_operator, no_workspace, no_plan, not_published, same_plan,
--     no_charge, bad_quantity, bad_note, bad_status, no_request, not_open), which src/ops/pg-store.ts maps to its result.
--   * assign_demo_plan(workspace): owned by ap_definer, run by ap_app in the demo copy's own transaction (src/modules/demo/
--     pg-store.ts). It gives a demo copy (demo_expires_at set) the newest published Demo version, only inside the workspace's
--     own scope, and only when it has no plan yet. With no published Demo version it gives nothing (the fallback above).
--   * purge_demo_workspace and ops_storage_bytes are replaced with the four new tables in their lists.

SET ROLE ap_migrator;

-- ─── Plan versions ───

CREATE UNIQUE INDEX plans_one_draft_per_code ON plans (code) WHERE state = 'draft';

CREATE FUNCTION plans_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code OR NEW.version IS DISTINCT FROM OLD.version OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a plan version keeps its code, version number and creation time' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.state = 'draft' THEN
    RETURN NEW;
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND NOT (OLD.state = 'published' AND NEW.state = 'retired') THEN
    RAISE EXCEPTION 'a % plan version cannot become %', OLD.state, NEW.state USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF (NEW.name, NEW.description, NEW.price_monthly_inr, NEW.price_yearly_inr, NEW.features)
     IS DISTINCT FROM (OLD.name, OLD.description, OLD.price_monthly_inr, OLD.price_yearly_inr, OLD.features) THEN
    RAISE EXCEPTION 'a % plan version cannot be changed: create a new draft version', OLD.state USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER plans_version_guard BEFORE UPDATE ON plans
  FOR EACH ROW EXECUTE FUNCTION plans_version_guard();

CREATE FUNCTION plan_limits_draft_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_state text;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT p.state INTO v_state FROM public.plans p WHERE p.id = OLD.plan_id;
    IF FOUND AND v_state <> 'draft' THEN
      RAISE EXCEPTION 'the limits of a % plan version cannot be changed: create a new draft version', v_state USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT p.state INTO v_state FROM public.plans p WHERE p.id = NEW.plan_id;
    IF FOUND AND v_state <> 'draft' THEN
      RAISE EXCEPTION 'the limits of a % plan version cannot be changed: create a new draft version', v_state USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END
$$;

CREATE TRIGGER plan_limits_draft_only BEFORE INSERT OR UPDATE OR DELETE ON plan_limits
  FOR EACH ROW EXECUTE FUNCTION plan_limits_draft_only();

-- The Demo plan of Addendum 16.12, so every demo copy can be given it. No price: it is not for sale.
UPDATE plans SET state = 'published' WHERE code = 'demo' AND version = 1 AND state = 'draft';

-- ─── Unit costs: fixed keys and the sharing rule (CR1-R57.1) ───

ALTER TABLE unit_costs ADD COLUMN sharing text CHECK (sharing IS NULL OR sharing IN ('even', 'usage'));
ALTER TABLE unit_costs ADD CONSTRAINT unit_costs_key_known
  CHECK (key IN ('ai_input_per_1k_tokens', 'ai_output_per_1k_tokens', 'storage_per_gb_month', 'fixed_monthly'));
ALTER TABLE unit_costs ADD CONSTRAINT unit_costs_model_for_ai
  CHECK ((key IN ('ai_input_per_1k_tokens', 'ai_output_per_1k_tokens')) = (model IS NOT NULL));
ALTER TABLE unit_costs ADD CONSTRAINT unit_costs_sharing_for_fixed
  CHECK ((key = 'fixed_monthly') = (sharing IS NOT NULL));

-- ─── Workspace tables ───

CREATE TABLE workspace_plans (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  plan_id uuid NOT NULL REFERENCES plans (id),
  plan_code text NOT NULL CHECK (plan_code ~ '^[a-z][a-z0-9_]{1,31}$'),
  plan_version integer NOT NULL CHECK (plan_version >= 1),
  plan_name text NOT NULL CHECK (length(plan_name) BETWEEN 1 AND 60),
  price_monthly_inr integer CHECK (price_monthly_inr >= 0),
  price_yearly_inr integer CHECK (price_yearly_inr >= 0),
  limits jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(limits) = 'object'),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  assigned_by uuid REFERENCES operators (id),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
ALTER TABLE workspace_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_plans_workspace_isolation ON workspace_plans
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE UNIQUE INDEX workspace_plans_current_idx ON workspace_plans (workspace_id) WHERE ended_at IS NULL;
CREATE INDEX workspace_plans_history_idx ON workspace_plans (workspace_id, started_at DESC);

CREATE TABLE workspace_charges (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  charge_id uuid NOT NULL REFERENCES service_charges (id),
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{1,31}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  kind text NOT NULL CHECK (kind IN ('one_time', 'monthly', 'per_event')),
  unit_price_inr integer NOT NULL CHECK (unit_price_inr >= 0),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000),
  note text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 300),
  added_at timestamptz NOT NULL DEFAULT now(),
  added_by uuid NOT NULL REFERENCES operators (id)
);
ALTER TABLE workspace_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_charges FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_charges_workspace_isolation ON workspace_charges
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE INDEX workspace_charges_added_idx ON workspace_charges (workspace_id, added_at DESC);
CREATE INDEX workspace_charges_month_idx ON workspace_charges (added_at);

CREATE TABLE usage_counters (
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  key text NOT NULL CHECK (key IN (
    'members', 'events_active', 'captures_month', 'imports_month', 'import_max_mb',
    'ai_tokens_day', 'ai_tokens_month', 'mcp_keys', 'mcp_calls_minute', 'api_calls_minute', 'storage_mb'
  )),
  value bigint NOT NULL DEFAULT 0 CHECK (value >= 0),
  overage bigint NOT NULL DEFAULT 0 CHECK (overage >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, month, key)
);
ALTER TABLE usage_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY usage_counters_workspace_isolation ON usage_counters
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE INDEX usage_counters_month_idx ON usage_counters (month);

CREATE TABLE plan_requests (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  requested_plan_code text NOT NULL CHECK (requested_plan_code ~ '^[a-z][a-z0-9_]{1,31}$'),
  message text CHECK (message IS NULL OR char_length(message) BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'declined')),
  operator_note text CHECK (operator_note IS NULL OR char_length(operator_note) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  requested_by uuid NOT NULL REFERENCES members (id),
  closed_at timestamptz,
  closed_by uuid REFERENCES operators (id),
  CHECK ((status = 'open') = (closed_at IS NULL)),
  CHECK ((closed_at IS NULL) = (closed_by IS NULL)),
  CHECK (operator_note IS NULL OR status <> 'open'),
  CHECK (closed_at IS NULL OR closed_at >= created_at)
);
ALTER TABLE plan_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE plan_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY plan_requests_workspace_isolation ON plan_requests
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE INDEX plan_requests_workspace_idx ON plan_requests (workspace_id, created_at DESC);
CREATE INDEX plan_requests_status_idx ON plan_requests (status, created_at DESC);

REVOKE ALL ON workspace_plans, workspace_charges, usage_counters, plan_requests FROM PUBLIC;
GRANT SELECT ON workspace_plans, workspace_charges TO ap_app;
GRANT SELECT, INSERT, UPDATE ON usage_counters TO ap_app;
GRANT SELECT, INSERT ON plan_requests TO ap_app;
GRANT SELECT, DELETE ON workspace_plans, workspace_charges, usage_counters, plan_requests TO ap_demo_purger;

-- ─── Operator write functions ───

CREATE FUNCTION ops_assign_plan(p_workspace_id uuid, p_plan text, p_operator_id uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_disabled boolean;
  v_plan public.plans%ROWTYPE;
  v_limits jsonb;
  v_current public.workspace_plans%ROWTYPE;
  v_id uuid := public.uuid_v7();
BEGIN
  SELECT o.disabled INTO v_disabled FROM public.operators o WHERE o.id = p_operator_id;
  IF NOT FOUND OR v_disabled THEN
    RAISE EXCEPTION 'not an active operator' USING ERRCODE = 'insufficient_privilege', HINT = 'not_operator';
  END IF;
  PERFORM 1 FROM public.workspaces w WHERE w.id = p_workspace_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'there is no such workspace' USING ERRCODE = 'no_data_found', HINT = 'no_workspace';
  END IF;

  IF p_plan ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT * INTO v_plan FROM public.plans p WHERE p.id = p_plan::uuid;
  ELSE
    SELECT * INTO v_plan FROM public.plans p WHERE p.code = p_plan AND p.state = 'published' ORDER BY p.version DESC LIMIT 1;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'there is no such published plan' USING ERRCODE = 'no_data_found', HINT = 'no_plan';
  END IF;
  IF v_plan.state <> 'published' THEN
    RAISE EXCEPTION 'only a published plan version can be assigned' USING ERRCODE = 'invalid_parameter_value', HINT = 'not_published';
  END IF;

  -- One assignment per workspace at a time, also when it has no plan row to lock yet.
  PERFORM pg_advisory_xact_lock(hashtextextended('ap.workspace_plans:' || p_workspace_id::text, 0));
  SELECT * INTO v_current FROM public.workspace_plans c WHERE c.workspace_id = p_workspace_id AND c.ended_at IS NULL;
  IF FOUND AND v_current.plan_id = v_plan.id THEN
    RAISE EXCEPTION 'the workspace already has this plan version' USING ERRCODE = 'invalid_parameter_value', HINT = 'same_plan';
  END IF;

  SELECT coalesce(jsonb_object_agg(l.key, jsonb_build_object('value', l.value, 'mode', l.mode)), '{}'::jsonb)
    INTO v_limits FROM public.plan_limits l WHERE l.plan_id = v_plan.id;

  IF v_current.id IS NOT NULL THEN
    UPDATE public.workspace_plans SET ended_at = now() WHERE id = v_current.id;
  END IF;
  INSERT INTO public.workspace_plans (id, workspace_id, plan_id, plan_code, plan_version, plan_name, price_monthly_inr, price_yearly_inr, limits, started_at, assigned_by)
  VALUES (v_id, p_workspace_id, v_plan.id, v_plan.code, v_plan.version, v_plan.name, v_plan.price_monthly_inr, v_plan.price_yearly_inr, v_limits, now(), p_operator_id);

  INSERT INTO public.ops_audit (operator_id, action, target_kind, target_id, before, after)
  VALUES (p_operator_id, 'plan_assigned', 'workspace', p_workspace_id::text,
    CASE WHEN v_current.id IS NULL THEN NULL ELSE jsonb_build_object('workspace_plan_id', v_current.id, 'plan_id', v_current.plan_id, 'plan_code', v_current.plan_code, 'plan_version', v_current.plan_version) END,
    jsonb_build_object('workspace_plan_id', v_id, 'plan_id', v_plan.id, 'plan_code', v_plan.code, 'plan_version', v_plan.version));

  RETURN v_id;
END
$$;

CREATE FUNCTION ops_add_charge(p_workspace_id uuid, p_charge_code text, p_quantity integer, p_note text, p_operator_id uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_disabled boolean;
  v_charge public.service_charges%ROWTYPE;
  v_note text := nullif(btrim(p_note), '');
  v_id uuid := public.uuid_v7();
BEGIN
  SELECT o.disabled INTO v_disabled FROM public.operators o WHERE o.id = p_operator_id;
  IF NOT FOUND OR v_disabled THEN
    RAISE EXCEPTION 'not an active operator' USING ERRCODE = 'insufficient_privilege', HINT = 'not_operator';
  END IF;
  PERFORM 1 FROM public.workspaces w WHERE w.id = p_workspace_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'there is no such workspace' USING ERRCODE = 'no_data_found', HINT = 'no_workspace';
  END IF;
  SELECT * INTO v_charge FROM public.service_charges c WHERE c.code = p_charge_code AND c.state = 'published';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'there is no such published service charge' USING ERRCODE = 'no_data_found', HINT = 'no_charge';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 1000 THEN
    RAISE EXCEPTION 'the quantity must be from 1 to 1000' USING ERRCODE = 'invalid_parameter_value', HINT = 'bad_quantity';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 300 THEN
    RAISE EXCEPTION 'the note must be at most 300 characters' USING ERRCODE = 'invalid_parameter_value', HINT = 'bad_note';
  END IF;

  INSERT INTO public.workspace_charges (id, workspace_id, charge_id, code, name, kind, unit_price_inr, quantity, note, added_at, added_by)
  VALUES (v_id, p_workspace_id, v_charge.id, v_charge.code, v_charge.name, v_charge.kind, v_charge.price_inr, p_quantity, v_note, now(), p_operator_id);

  INSERT INTO public.ops_audit (operator_id, action, target_kind, target_id, before, after)
  VALUES (p_operator_id, 'charge_added', 'workspace', p_workspace_id::text, NULL,
    jsonb_build_object('workspace_charge_id', v_id, 'charge_code', v_charge.code, 'quantity', p_quantity, 'unit_price_inr', v_charge.price_inr,
      'total_inr', v_charge.price_inr::bigint * p_quantity, 'note', v_note IS NOT NULL));

  RETURN v_id;
END
$$;

CREATE FUNCTION ops_close_plan_request(p_request_id uuid, p_status text, p_note text, p_operator_id uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_disabled boolean;
  v_request public.plan_requests%ROWTYPE;
  v_note text := nullif(btrim(p_note), '');
BEGIN
  SELECT o.disabled INTO v_disabled FROM public.operators o WHERE o.id = p_operator_id;
  IF NOT FOUND OR v_disabled THEN
    RAISE EXCEPTION 'not an active operator' USING ERRCODE = 'insufficient_privilege', HINT = 'not_operator';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('done', 'declined') THEN
    RAISE EXCEPTION 'a plan request is closed as done or declined' USING ERRCODE = 'invalid_parameter_value', HINT = 'bad_status';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'the note must be at most 1000 characters' USING ERRCODE = 'invalid_parameter_value', HINT = 'bad_note';
  END IF;
  SELECT * INTO v_request FROM public.plan_requests r WHERE r.id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'there is no such plan request' USING ERRCODE = 'no_data_found', HINT = 'no_request';
  END IF;
  IF v_request.status <> 'open' THEN
    RAISE EXCEPTION 'the plan request is already %', v_request.status USING ERRCODE = 'invalid_parameter_value', HINT = 'not_open';
  END IF;

  UPDATE public.plan_requests SET status = p_status, operator_note = v_note, closed_at = greatest(now(), v_request.created_at), closed_by = p_operator_id
  WHERE id = p_request_id;

  INSERT INTO public.ops_audit (operator_id, action, target_kind, target_id, before, after)
  VALUES (p_operator_id, 'plan_request_closed', 'plan_request', p_request_id::text,
    jsonb_build_object('status', 'open', 'workspace_id', v_request.workspace_id, 'requested_plan_code', v_request.requested_plan_code),
    jsonb_build_object('status', p_status, 'workspace_id', v_request.workspace_id, 'note', v_note IS NOT NULL));

  RETURN v_request.workspace_id;
END
$$;

-- ─── Operator read functions ───

CREATE FUNCTION ops_plan_requests(p_status text)
RETURNS TABLE (id uuid, workspace_id uuid, workspace_name text, requested_plan_code text, message text, status text, operator_note text,
  created_at timestamptz, closed_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_status IS NOT NULL AND p_status NOT IN ('open', 'done', 'declined') THEN
    RAISE EXCEPTION 'the status must be open, done or declined' USING ERRCODE = 'invalid_parameter_value', HINT = 'bad_status';
  END IF;
  RETURN QUERY
    SELECT r.id, r.workspace_id, w.name, r.requested_plan_code, r.message, r.status, r.operator_note, r.created_at, r.closed_at
    FROM public.plan_requests r
    JOIN public.workspaces w ON w.id = r.workspace_id
    WHERE p_status IS NULL OR r.status = p_status
    ORDER BY r.created_at DESC, r.id DESC;
END
$$;

CREATE FUNCTION ops_workspace_charges(p_month date)
RETURNS TABLE (id uuid, workspace_id uuid, code text, name text, kind text, quantity integer, unit_price_inr integer, total_inr bigint, added_at timestamptz)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.id, c.workspace_id, c.code, c.name, c.kind, c.quantity, c.unit_price_inr, c.unit_price_inr::bigint * c.quantity, c.added_at
  FROM public.workspace_charges c
  WHERE c.added_at >= date_trunc('month', p_month::timestamp) AT TIME ZONE 'UTC'
    AND c.added_at < (date_trunc('month', p_month::timestamp) + interval '1 month') AT TIME ZONE 'UTC'
  ORDER BY c.added_at, c.id
$$;

CREATE FUNCTION ops_usage_counters(p_month date)
RETURNS TABLE (workspace_id uuid, key text, value bigint, overage bigint)
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.workspace_id, u.key, u.value, u.overage
  FROM public.usage_counters u
  WHERE u.month = date_trunc('month', p_month::timestamp)::date
  ORDER BY u.workspace_id, u.key
$$;

-- The result columns change (plan version and monthly price), which CREATE OR REPLACE cannot do: dropped and made again in
-- this file's one transaction, with its owner and grant.
DROP FUNCTION ops_workspace_summary();
CREATE FUNCTION ops_workspace_summary()
RETURNS TABLE (id uuid, name text, plan_code text, plan_version integer, price_monthly_inr integer, member_count bigint,
  created_at timestamptz, sandbox boolean, demo boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.id, w.name, p.plan_code, p.plan_version, p.price_monthly_inr,
    (SELECT count(*) FROM public.members m WHERE m.workspace_id = w.id AND m.removed_at IS NULL),
    w.created_at, w.sandbox, w.demo_expires_at IS NOT NULL
  FROM public.workspaces w
  LEFT JOIN public.workspace_plans p ON p.workspace_id = w.id AND p.ended_at IS NULL
  ORDER BY w.created_at, w.id
$$;

-- The functions are owned by ap_ops_definer; making them and replacing ops_storage_bytes (which keeps its owner) needs CREATE
-- on the schema for that role while it happens.
GRANT CREATE ON SCHEMA public TO ap_ops_definer;

-- 0035 with the four new tenant tables. tests/unit/ops-functions-pg.test.ts checks the list against the catalog.
CREATE OR REPLACE FUNCTION ops_storage_bytes()
RETURNS TABLE (workspace_id uuid, bytes bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_tables text[] := ARRAY[
    'plan_requests', 'workspace_charges', 'workspace_plans', 'usage_counters',
    'guardian_requests', 'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'erasure_requests', 'consent_receipts', 'captures',
    'interactions', 'opportunity_stage_history', 'opportunities', 'next_actions', 'drafts', 'merges', 'facts', 'identities',
    'source_items', 'imports', 'people', 'organisations', 'events', 'public_tokens', 'ai_usage_calls', 'ai_usage', 'invites',
    'jobs', 'members'
  ];
  v_sizes text;
BEGIN
  SELECT string_agg(format('SELECT t.workspace_id, sum(pg_column_size(t.*))::bigint AS size FROM public.%I t GROUP BY t.workspace_id', x), ' UNION ALL ')
    INTO v_sizes FROM unnest(v_tables) AS x;
  RETURN QUERY EXECUTE
    'SELECT w.id, coalesce(sum(s.size), 0)::bigint FROM public.workspaces w LEFT JOIN (' || v_sizes || ') s ON s.workspace_id = w.id '
    'GROUP BY w.id ORDER BY w.id';
END
$$;

-- ─── Owner and grants of the operator functions ───

GRANT SELECT ON workspace_plans, workspace_charges, usage_counters, plan_requests, plans, plan_limits, service_charges TO ap_ops_definer;
GRANT INSERT, UPDATE (ended_at) ON workspace_plans TO ap_ops_definer;
GRANT INSERT ON workspace_charges TO ap_ops_definer;
GRANT UPDATE (status, operator_note, closed_at, closed_by) ON plan_requests TO ap_ops_definer;

ALTER FUNCTION ops_assign_plan(uuid, text, uuid) OWNER TO ap_ops_definer;
ALTER FUNCTION ops_add_charge(uuid, text, integer, text, uuid) OWNER TO ap_ops_definer;
ALTER FUNCTION ops_close_plan_request(uuid, text, text, uuid) OWNER TO ap_ops_definer;
ALTER FUNCTION ops_plan_requests(text) OWNER TO ap_ops_definer;
ALTER FUNCTION ops_workspace_charges(date) OWNER TO ap_ops_definer;
ALTER FUNCTION ops_usage_counters(date) OWNER TO ap_ops_definer;
ALTER FUNCTION ops_workspace_summary() OWNER TO ap_ops_definer;
REVOKE CREATE ON SCHEMA public FROM ap_ops_definer;

REVOKE ALL ON FUNCTION ops_assign_plan(uuid, text, uuid), ops_add_charge(uuid, text, integer, text, uuid),
  ops_close_plan_request(uuid, text, text, uuid), ops_plan_requests(text), ops_workspace_charges(date), ops_usage_counters(date),
  ops_workspace_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops_assign_plan(uuid, text, uuid), ops_add_charge(uuid, text, integer, text, uuid),
  ops_close_plan_request(uuid, text, text, uuid), ops_plan_requests(text), ops_workspace_charges(date), ops_usage_counters(date),
  ops_workspace_summary() TO ap_ops;

-- ─── The Demo plan for a new demo copy (CR1-R56.8) ───

CREATE FUNCTION assign_demo_plan(p_workspace_id uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_current uuid;
  v_plan public.plans%ROWTYPE;
  v_limits jsonb;
  v_id uuid := public.uuid_v7();
BEGIN
  IF p_workspace_id IS NULL OR nullif(current_setting('app.workspace_id', true), '') IS DISTINCT FROM p_workspace_id::text THEN
    RAISE EXCEPTION 'assign_demo_plan runs only inside the workspace it assigns' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM 1 FROM public.workspaces w WHERE w.id = p_workspace_id AND w.demo_expires_at IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'workspace is not a demo copy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ap.workspace_plans:' || p_workspace_id::text, 0));
  SELECT c.id INTO v_current FROM public.workspace_plans c WHERE c.workspace_id = p_workspace_id AND c.ended_at IS NULL;
  IF FOUND THEN
    RETURN v_current;
  END IF;
  SELECT * INTO v_plan FROM public.plans p WHERE p.code = 'demo' AND p.state = 'published' ORDER BY p.version DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(jsonb_object_agg(l.key, jsonb_build_object('value', l.value, 'mode', l.mode)), '{}'::jsonb)
    INTO v_limits FROM public.plan_limits l WHERE l.plan_id = v_plan.id;
  INSERT INTO public.workspace_plans (id, workspace_id, plan_id, plan_code, plan_version, plan_name, price_monthly_inr, price_yearly_inr, limits, started_at, assigned_by)
  VALUES (v_id, p_workspace_id, v_plan.id, v_plan.code, v_plan.version, v_plan.name, v_plan.price_monthly_inr, v_plan.price_yearly_inr, v_limits, now(), NULL);
  RETURN v_id;
END
$$;

GRANT SELECT ON plans, plan_limits TO ap_definer;
GRANT SELECT, INSERT ON workspace_plans TO ap_definer;
GRANT CREATE ON SCHEMA public TO ap_definer;
ALTER FUNCTION assign_demo_plan(uuid) OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;
REVOKE ALL ON FUNCTION assign_demo_plan(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION assign_demo_plan(uuid) TO ap_app;

-- ─── Demo purge (0032 with the four new tables first) ───
GRANT CREATE ON SCHEMA public TO ap_demo_purger;
CREATE OR REPLACE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
    'plan_requests', 'workspace_charges', 'workspace_plans', 'usage_counters',
    'guardian_requests', 'review_items', 'consent_events', 'ledger_checkpoints', 'audit_log', 'erasure_requests', 'consent_receipts', 'captures',
    'interactions', 'opportunity_stage_history', 'opportunities', 'next_actions', 'drafts', 'merges', 'facts', 'identities',
    'source_items', 'imports', 'people', 'organisations', 'events', 'public_tokens', 'ai_usage_calls', 'ai_usage', 'invites',
    'jobs', 'members'
  ];
  v_table text;
  v_n bigint;
  v_counts jsonb := '{}'::jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_workspace_id::text, 0));

  SELECT w.demo_expires_at INTO v_expires FROM public.workspaces w WHERE w.id = p_workspace_id;
  IF NOT FOUND THEN
    RETURN NULL; -- already gone
  END IF;
  IF v_expires IS NULL OR v_expires > now() THEN
    RAISE EXCEPTION 'workspace is not an expired demo copy' USING ERRCODE = 'insufficient_privilege';
  END IF;

  PERFORM set_config('ap.demo_purge_workspace', p_workspace_id::text, true);

  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('DELETE FROM public.%I WHERE workspace_id = $1', v_table) USING p_workspace_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object(v_table, v_n);
  END LOOP;

  DELETE FROM public.sessions s USING public.users u WHERE s.user_id = u.id AND u.home_workspace_id = p_workspace_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('sessions', v_n);
  DELETE FROM public.users WHERE home_workspace_id = p_workspace_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('users', v_n);

  DELETE FROM public.workspaces WHERE id = p_workspace_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('workspaces', v_n);

  PERFORM set_config('ap.demo_purge_workspace', '', true);
  RAISE LOG 'purged demo workspace %: %', p_workspace_id, v_counts;
  RETURN v_counts;
END
$$;

REVOKE CREATE ON SCHEMA public FROM ap_demo_purger;

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010 and later) so the append-only check sees the guard in this file: the
-- operator functions write ops_audit, and the purge and storage lists name the append-only tables. Behaviour is unchanged.
CREATE OR REPLACE TRIGGER ops_audit_no_update_delete BEFORE UPDATE OR DELETE ON ops_audit
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER cr_append_only_rows BEFORE UPDATE OR DELETE ON consent_receipts
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER ce_append_only_rows BEFORE UPDATE OR DELETE ON consent_events
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER ledger_checkpoints_no_update_delete BEFORE UPDATE OR DELETE ON ledger_checkpoints
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE OR REPLACE TRIGGER opportunity_stage_history_no_update_delete BEFORE UPDATE OR DELETE ON opportunity_stage_history
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

RESET ROLE;
