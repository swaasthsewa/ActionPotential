// Links into the /admin tabs that CR-01 tasks 52.3 and 52.4 build (and Business details, CR-02 W2-J6) (design "Workspace admin `/admin`": tabs are `?tab=`
// server-rendered links). Pure; also safe for client islands (no imports). Routes answer with these, so a result notice lands
// on the tab that made the change.

export type AdminTabId = "business" | "integrations" | "ai" | "privacy" | "audit";

/** `/admin?tab=<tab>` plus the given non-empty values, in the order given. */
export function adminTabHref(tab: AdminTabId, params: Record<string, string | number | null | undefined> = {}): string {
  const q = new URLSearchParams({ tab });
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && String(v) !== "") q.set(k, String(v));
  return `/admin?${q.toString()}`;
}
