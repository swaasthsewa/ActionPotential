// View-model for the /admin shell (CR-01 task 52.1; CR1-R51.1, CR1-R51.2, CR1-R13.1, Addendum OD-W and 16.2). Pure: no I/O, no
// React. The tabs are server-rendered links (?tab=), the header is one plain sentence about the workspace, and /settings
// redirects to the Workspace tab with its fixed notice codes kept.
import { WORKSPACE_SETTINGS_HREF } from "./settings.ts";

export const ADMIN_PATH = "/admin";

export const ADMIN_TABS = [
  { id: "workspace", label: "Workspace" },
  { id: "members", label: "Members and roles" },
  { id: "integrations", label: "Integrations" },
  { id: "ai", label: "AI usage" },
  { id: "privacy", label: "Data and privacy" },
  { id: "audit", label: "Audit log" },
  { id: "plan", label: "Plan and usage" },
] as const;

export type AdminTabId = (typeof ADMIN_TABS)[number]["id"];

export const DEFAULT_TAB: AdminTabId = "workspace";

/** The Plan and usage tab until the operator console (phase M, CR1-R59) supplies plans and limits. */
export const PLAN_PLACEHOLDER = "Plans and usage limits come with the operator console.";

export function isAdminTab(value: unknown): value is AdminTabId {
  return typeof value === "string" && ADMIN_TABS.some((t) => t.id === value);
}

/** The tab named in ?tab=, or the Workspace tab for a missing or unknown value. */
export function adminTab(raw: unknown): AdminTabId {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return isAdminTab(v) ? v : DEFAULT_TAB;
}

export const adminTabHref = (id: AdminTabId): string => `${ADMIN_PATH}?tab=${id}`;

export interface AdminTabLink {
  id: AdminTabId;
  label: string;
  href: string;
  current: boolean;
}

export function adminTabLinks(current: AdminTabId): AdminTabLink[] {
  return ADMIN_TABS.map((t) => ({ id: t.id, label: t.label, href: adminTabHref(t.id), current: t.id === current }));
}

/** Counts for the header sentence, read in one workspace transaction. */
export interface AdminSummary {
  /** Active members (removed members are not counted). */
  members: number;
  /** MCP keys that still work (not revoked). */
  mcpKeys: number;
  openErasureRequests: number;
}

const count = (n: number, one: string, many: string): string => (n === 0 ? `no ${many}` : `${n} ${n === 1 ? one : many}`);

/**
 * The h1 sentence, for example "3 members, 1 MCP key and no open erasure requests". The first word is capitalised. When the
 * counts could not be read the sentence says what the page is for instead.
 */
export function adminHeadline(s: AdminSummary | null): string {
  if (!s) return "Members, settings and records of your workspace";
  const text = `${count(s.members, "member", "members")}, ${count(s.mcpKeys, "MCP key", "MCP keys")} and ${count(s.openErasureRequests, "open erasure request", "open erasure requests")}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Next.js gives a repeated query key as an array; the tabs read the first value only. */
export function flatQuery(raw: Record<string, string | string[] | undefined> | undefined): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(raw ?? {})) out[k] = Array.isArray(v) ? v[0] : v;
  return out;
}

// Only these notice keys move across from an old /settings link; the values are the settings tab's own fixed codes.
const CARRIED = ["saved", "error"] as const;
const CODE = /^[a-z0-9_]{1,32}$/;

/** Where /settings sends the browser (CR1-R51.1): the Workspace tab, keeping ?saved= and ?error= when they look like codes. */
export function settingsRedirect(q: Record<string, string | undefined>): string {
  let href = WORKSPACE_SETTINGS_HREF;
  for (const k of CARRIED) {
    const v = q[k];
    if (v !== undefined && CODE.test(v)) href += `&${k}=${v}`;
  }
  return href;
}
