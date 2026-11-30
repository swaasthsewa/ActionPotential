-- 0007: lists expired Demo_Copy workspaces for the hourly cleanup job (AC-R13.2b, AC-R32.6). Forward-only.
-- workspaces is limited to its own row by RLS, so the Worker cannot find other expired copies. This definer function returns
-- only ids. Deleting a copy is not provided here: consent_receipts, consent_events, ledger_checkpoints and audit_log are
-- append-only (0003), so removing a workspace needs the erasure design (see docs/decisions.md).

SET ROLE ap_migrator;

CREATE FUNCTION expired_demo_workspaces(p_now timestamptz, p_limit integer DEFAULT 100)
RETURNS TABLE (id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.id FROM public.workspaces w
  WHERE w.demo_expires_at IS NOT NULL AND w.demo_expires_at <= p_now
  ORDER BY w.demo_expires_at, w.id
  LIMIT greatest(p_limit, 1)
$$;

GRANT CREATE ON SCHEMA public TO ap_definer;
GRANT SELECT ON workspaces TO ap_definer;
ALTER FUNCTION expired_demo_workspaces(timestamptz, integer) OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;
REVOKE ALL ON FUNCTION expired_demo_workspaces(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION expired_demo_workspaces(timestamptz, integer) TO ap_app;

RESET ROLE;
