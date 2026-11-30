-- 0013: lists workspace ids for the Scheduler tick (AC-R32.3). Forward-only. Provisional default, pending owner confirmation
-- (docs/decisions.md, "Scheduler workspace listing").
-- RLS limits ap_app to its own workspace, so the Scheduler cannot enumerate workspaces. This definer function returns only ids
-- (no names, no other columns), a keyset page at a time, and leaves out Demo_Copies that have reached their expiry (0007 and
-- 0010 remove those). Same pattern as expired_demo_workspaces in 0007.

SET ROLE ap_migrator;

CREATE FUNCTION list_workspace_ids(p_after uuid DEFAULT NULL, p_limit integer DEFAULT 500)
RETURNS TABLE (id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.id FROM public.workspaces w
  WHERE (p_after IS NULL OR w.id > p_after)
    AND (w.demo_expires_at IS NULL OR w.demo_expires_at > now())
  ORDER BY w.id
  LIMIT least(greatest(p_limit, 1), 1000)
$$;

GRANT CREATE ON SCHEMA public TO ap_definer;
GRANT SELECT ON workspaces TO ap_definer;
ALTER FUNCTION list_workspace_ids(uuid, integer) OWNER TO ap_definer;
REVOKE CREATE ON SCHEMA public FROM ap_definer;
REVOKE ALL ON FUNCTION list_workspace_ids(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION list_workspace_ids(uuid, integer) TO ap_app;

RESET ROLE;
