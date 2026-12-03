// The operator console tabs (CR1-R54), in the order the navigation shows them. app/ops/layout.tsx draws the tab bar and
// app/ops/page.tsx the landing list from this one list; each tab page lives at app/ops/<slug>/page.tsx.
export interface OpsTab {
  /** The path segment: the tab opens at /ops/<slug>. */
  slug: string;
  label: string;
}

export const OPS_TABS: readonly OpsTab[] = [
  { slug: "health", label: "Health" },
  { slug: "jobs", label: "Jobs" },
  { slug: "ai-spend", label: "AI spend" },
  { slug: "demo-copies", label: "Demo copies" },
  { slug: "flags", label: "Flags" },
  { slug: "workspaces", label: "Workspaces" },
  // Phase M (CR-01 tasks 62.1, 63.1, 64.1, 65.1, 65.2; Addendum 16.3).
  { slug: "plans", label: "Plans and pricing" },
  { slug: "limits", label: "Limits" },
  { slug: "unit-costs", label: "Unit costs" },
  { slug: "service-charges", label: "Service charges" },
  { slug: "plan-requests", label: "Plan requests" },
  { slug: "audit", label: "Operator audit" },
];

export const opsTabHref = (tab: OpsTab): string => `/ops/${tab.slug}`;

/** The tab a path belongs to (for aria-current), or null for /ops itself, the sign-in page and anything else. */
export function currentOpsTab(path: string | null): OpsTab | null {
  if (path === null) return null;
  return OPS_TABS.find((t) => path === opsTabHref(t) || path.startsWith(`${opsTabHref(t)}/`)) ?? null;
}
