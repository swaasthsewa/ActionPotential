-- 0040: Go live (leaving Sandbox_Mode) and the business's own identifiers (CR-02 tasks W2-J5 and W2-J6; CR2-R30.1 to
-- CR2-R30.3, CR2-P3; design "Go live" and "Migration slots"). Forward-only.
--   * workspaces.live_since: when the workspace left Sandbox_Mode, NULL while it is in Sandbox_Mode. A workspace is live when
--     sandbox is false. Workspaces made live before this migration (sandbox false) keep live_since NULL: no date was recorded.
--     A demo copy is never live (workspaces_demo_not_live).
--   * workspaces_live_guard (BEFORE INSERT OR UPDATE, runs as the caller): sandbox and live_since change only inside
--     ops_set_live, whose statements run as its owner ap_ops_definer; any other role is refused, ap_app included. A new row may
--     not carry live_since. (W3-L6's 0045 trigger for sandbox can rely on this one.)
--   * go_live_events (tenant table): one row per Go live or Return to sandbox, with the operator's reason (1 to 500
--     characters) and the operator. Append-only: reject_mutation() refuses UPDATE, DELETE and TRUNCATE (only the demo purge may
--     delete a copy's rows, and a demo copy never has one). ap_app may read it (the owner's status on /admin); only ops_set_live
--     writes it.
--   * workspace_own_identifiers (tenant table, CR2-R30.3): the business's own phones (E.164), emails (lower case), GSTINs (15
--     characters, upper case) and SKU codes (1 to 40 characters), unique per workspace, kind and value. The number check of
--     drafts accepts them without a source (ownIdentifiers in src/ops/contracts.ts). ap_app may read, insert and delete (the
--     owner's Business details tab on /admin, src/ops/own-identifiers-pg.ts, with an audit row in the same transaction).
--   * ops_set_live(workspace, live, reason, operator): owned by ap_ops_definer like the other ops_ functions (0035, 0036):
--     SECURITY DEFINER, SET search_path = pg_catalog, public, revoked from PUBLIC, EXECUTE for ap_ops only. It is the only writer
--     of workspaces.sandbox and live_since. Go live needs the blocking checks of goLiveChecks (src/ops/go-live.ts): a grievance
--     contact and a plan in use (workspace_plans). Owner MFA does not exist in this release, and no plan records a domain, so
--     neither blocks. Each call writes exactly one go_live_events row, one ops_audit row and one audit_log row of the workspace
--     (actor operator:<id>; the clock offset applies as in erase_person). The ops_audit and audit_log rows say only that there
--     was a reason, never its text. A refusal raises with a reason code in the HINT (not_operator, invalid, bad_reason,
--     no_workspace, demo_copy, already_live, already_sandbox, checks_open), mapped by src/ops/pg-store.ts.
--   * ops_go_live_facts(): per workspace, what the checks need and nothing about a person: sandbox, demo, live_since, whether a
--     grievance contact is set (never the contact) and the plan code in use.
--   * ops_storage_bytes and purge_demo_workspace (0037) are replaced with the two new tables first in their lists.

SET ROLE ap_migrator;

-- ─── workspaces: live_since and its guard ───

ALTER TABLE workspaces ADD COLUMN live_since timestamptz;
ALTER TABLE workspaces ADD CONSTRAINT workspaces_live_since_not_sandbox CHECK (live_since IS NULL OR NOT sandbox);
ALTER TABLE workspaces ADD CONSTRAINT workspaces_demo_not_live CHECK (demo_expires_at IS NULL OR live_since IS NULL);

CREATE FUNCTION workspaces_live_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.live_since IS NOT NULL THEN
      RAISE EXCEPTION 'a new workspace starts without live_since: only ops_set_live sets it' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.sandbox, NEW.live_since) IS DISTINCT FROM (OLD.sandbox, OLD.live_since) AND current_user <> 'ap_ops_definer' THEN
    RAISE EXCEPTION 'sandbox and live_since change only through ops_set_live' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER workspaces_live_guard BEFORE INSERT OR UPDATE ON workspaces
  FOR EACH ROW EXECUTE FUNCTION workspaces_live_guard();

-- ─── go_live_events (append-only) ───

CREATE TABLE go_live_events (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  action text NOT NULL CHECK (action IN ('live', 'sandbox')),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason)),
  operator_id uuid NOT NULL REFERENCES operators (id),
  at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE go_live_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE go_live_events FORCE ROW LEVEL SECURITY;
CREATE POLICY go_live_events_workspace_isolation ON go_live_events
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
CREATE INDEX go_live_events_workspace_idx ON go_live_events (workspace_id, at DESC);
CREATE TRIGGER go_live_events_no_update_delete BEFORE UPDATE OR DELETE ON go_live_events
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER go_live_events_no_truncate BEFORE TRUNCATE ON go_live_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();

-- ─── workspace_own_identifiers ───

CREATE TABLE workspace_own_identifiers (
  id uuid PRIMARY KEY DEFAULT uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  kind text NOT NULL CHECK (kind IN ('phone', 'email', 'gstin', 'sku')),
  value_normalised text NOT NULL CHECK (char_length(value_normalised) BETWEEN 1 AND 254 AND value_normalised = btrim(value_normalised)),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, kind, value_normalised),
  CHECK (kind <> 'phone' OR value_normalised ~ '^\+[1-9][0-9]{7,14}$'),
  CHECK (kind <> 'email' OR (value_normalised = lower(value_normalised) AND value_normalised ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
  CHECK (kind <> 'gstin' OR value_normalised ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  CHECK (kind <> 'sku' OR (char_length(value_normalised) <= 40 AND value_normalised !~ '[[:cntrl:]]'))
);
ALTER TABLE workspace_own_identifiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_own_identifiers FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_own_identifiers_workspace_isolation ON workspace_own_identifiers
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

REVOKE ALL ON go_live_events, workspace_own_identifiers FROM PUBLIC;
GRANT SELECT ON go_live_events TO ap_app;
GRANT SELECT, INSERT, DELETE ON workspace_own_identifiers TO ap_app;
GRANT SELECT, DELETE ON go_live_events, workspace_own_identifiers TO ap_demo_purger;

-- ─── Operator functions: Go live and its facts ───

CREATE FUNCTION ops_set_live(p_workspace_id uuid, p_live boolean, p_reason text, p_operator_id uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_disabled boolean;
  v_ws public.workspaces%ROWTYPE;
  v_reason text := btrim(p_reason);
  v_event uuid := public.uuid_v7();
  v_at timestamptz := now();
  v_live_since timestamptz;
BEGIN
  SELECT o.disabled INTO v_disabled FROM public.operators o WHERE o.id = p_operator_id;
  IF NOT FOUND OR v_disabled THEN
    RAISE EXCEPTION 'not an active operator' USING ERRCODE = 'insufficient_privilege', HINT = 'not_operator';
  END IF;
  IF p_live IS NULL THEN
    RAISE EXCEPTION 'say whether the workspace goes live or returns to sandbox' USING ERRCODE = 'invalid_parameter_value', HINT = 'invalid';
  END IF;
  IF v_reason IS NULL OR char_length(v_reason) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'a reason of 1 to 500 characters is needed' USING ERRCODE = 'invalid_parameter_value', HINT = 'bad_reason';
  END IF;
  SELECT * INTO v_ws FROM public.workspaces w WHERE w.id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'there is no such workspace' USING ERRCODE = 'no_data_found', HINT = 'no_workspace';
  END IF;
  IF v_ws.demo_expires_at IS NOT NULL THEN
    RAISE EXCEPTION 'a demo copy stays in sandbox mode' USING ERRCODE = 'insufficient_privilege', HINT = 'demo_copy';
  END IF;
  IF p_live AND NOT v_ws.sandbox THEN
    RAISE EXCEPTION 'the workspace is live already' USING ERRCODE = 'invalid_parameter_value', HINT = 'already_live';
  END IF;
  IF NOT p_live AND v_ws.sandbox THEN
    RAISE EXCEPTION 'the workspace is in sandbox mode already' USING ERRCODE = 'invalid_parameter_value', HINT = 'already_sandbox';
  END IF;
  -- The blocking checks of goLiveChecks (src/ops/go-live.ts): a grievance contact and a plan in use.
  IF p_live AND (nullif(btrim(coalesce(v_ws.grievance_contact, '')), '') IS NULL
      OR NOT EXISTS (SELECT 1 FROM public.workspace_plans p WHERE p.workspace_id = p_workspace_id AND p.ended_at IS NULL)) THEN
    RAISE EXCEPTION 'the checks for going live are not all met' USING ERRCODE = 'invalid_parameter_value', HINT = 'checks_open';
  END IF;

  v_live_since := CASE WHEN p_live THEN v_at ELSE NULL END;
  UPDATE public.workspaces SET sandbox = NOT p_live, live_since = v_live_since WHERE id = p_workspace_id;

  INSERT INTO public.go_live_events (id, workspace_id, action, reason, operator_id, at)
  VALUES (v_event, p_workspace_id, CASE WHEN p_live THEN 'live' ELSE 'sandbox' END, v_reason, p_operator_id, v_at);

  INSERT INTO public.ops_audit (operator_id, action, target_kind, target_id, before, after)
  VALUES (p_operator_id, CASE WHEN p_live THEN 'workspace_went_live' ELSE 'workspace_returned_to_sandbox' END, 'workspace', p_workspace_id::text,
    jsonb_build_object('sandbox', v_ws.sandbox, 'live_since', v_ws.live_since),
    jsonb_build_object('sandbox', NOT p_live, 'live_since', v_live_since, 'go_live_event_id', v_event, 'reason', true));

  INSERT INTO public.audit_log (workspace_id, created_at, actor, action, entity, entity_id, before, after)
  VALUES (p_workspace_id, v_at + make_interval(days => coalesce(v_ws.clock_offset_days, 0)), 'operator:' || p_operator_id::text,
    CASE WHEN p_live THEN 'workspace.go_live' ELSE 'workspace.return_to_sandbox' END, 'workspace', p_workspace_id::text,
    jsonb_build_object('sandbox', v_ws.sandbox),
    jsonb_build_object('sandbox', NOT p_live, 'go_live_event_id', v_event, 'reason', true));

  RETURN v_event;
END
$$;

CREATE FUNCTION ops_go_live_facts()
RETURNS TABLE (workspace_id uuid, sandbox boolean, demo boolean, live_since timestamptz, grievance_contact_set boolean, plan_code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.id, w.sandbox, w.demo_expires_at IS NOT NULL, w.live_since,
    nullif(btrim(coalesce(w.grievance_contact, '')), '') IS NOT NULL, p.plan_code
  FROM public.workspaces w
  LEFT JOIN public.workspace_plans p ON p.workspace_id = w.id AND p.ended_at IS NULL
  ORDER BY w.created_at, w.id
$$;

GRANT SELECT, INSERT ON go_live_events TO ap_ops_definer;
GRANT SELECT ON workspace_own_identifiers TO ap_ops_definer;
GRANT INSERT ON audit_log TO ap_ops_definer;
GRANT UPDATE (sandbox, live_since) ON workspaces TO ap_ops_definer;

-- The functions are owned by ap_ops_definer; making them and replacing ops_storage_bytes (which keeps its owner) needs CREATE
-- on the schema for that role while it happens.
GRANT CREATE ON SCHEMA public TO ap_ops_definer;

-- 0037 with the two new tenant tables. tests/unit/ops-functions-pg.test.ts checks the list against the catalog.
CREATE OR REPLACE FUNCTION ops_storage_bytes()
RETURNS TABLE (workspace_id uuid, bytes bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_tables text[] := ARRAY[
    'go_live_events', 'workspace_own_identifiers',
    'reminders',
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

ALTER FUNCTION ops_set_live(uuid, boolean, text, uuid) OWNER TO ap_ops_definer;
ALTER FUNCTION ops_go_live_facts() OWNER TO ap_ops_definer;
REVOKE CREATE ON SCHEMA public FROM ap_ops_definer;

REVOKE ALL ON FUNCTION ops_set_live(uuid, boolean, text, uuid), ops_go_live_facts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops_set_live(uuid, boolean, text, uuid), ops_go_live_facts() TO ap_ops;

-- ─── Demo purge (0037 with the two new tables first) ───
GRANT CREATE ON SCHEMA public TO ap_demo_purger;
CREATE OR REPLACE FUNCTION purge_demo_workspace(p_workspace_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_expires timestamptz;
  v_tables text[] := ARRAY[
    'go_live_events', 'workspace_own_identifiers',
    'reminders',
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

-- Re-stated with CREATE OR REPLACE TRIGGER (as in 0010 and later) so the append-only check sees the guard in this file:
-- ops_set_live writes ops_audit and audit_log, and the purge and storage lists name the append-only tables. Behaviour is
-- unchanged.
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
