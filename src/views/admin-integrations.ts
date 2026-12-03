// View-model for the /admin Integrations tab (CR-01 task 52.3; CR1-R51.2, original task 34: AC-R14.4a, AC-R14.4b, AC-R19.3;
// CR-U07 restyles the key display; CR-02 W2-J6, CR2-R30.4: the key is shown only inside this tab). Pure. The key list comes from McpKeyAdminStore.list (only row ids and dates: the key and
// its hash never leave the database). Result notices are fixed words for fixed `?saved=` and `?error=` codes.
import type { McpKeyRecord } from "../modules/mcp-key/index.ts";
import type { BadgeKind } from "../../components/shell-model.ts";
import { adminTabHref } from "./admin-hrefs.ts";
import { zonedDate, zonedDateTime } from "./zoned-time.ts";

export const INTEGRATIONS_HREF = adminTabHref("integrations");
export const REVOKE_ACTION = "/api/settings/mcp-key/revoke";
export const CREATE_ACTION = "/api/settings/mcp-key";
export const MCP_DOCS_HREF = "/docs/mcp-and-power";

export const INTEGRATIONS_INTRO =
  "An MCP key lets Kiro read this workspace and write drafts for your approval through the ActionPotential MCP server. It never approves, hands over, sends or deletes. Only the key's SHA-256 hash is stored.";
export const LAST_USED_NOTE = "The App does not record when a key was last used.";

export interface McpKeyRowView {
  id: string;
  /** The last 8 characters of the key's row id: uuid v7 ids made a minute apart share their first characters. */
  shortId: string;
  created: string;
  createdIso: string;
  revoked: string | null;
  badge: Extract<BadgeKind, "key_active" | "key_revoked">;
  /** Only an active key can be revoked. */
  canRevoke: boolean;
}

export const shortKeyRowId = (id: string): string => id.replace(/-/g, "").slice(-8);

export function mcpKeyRows(records: McpKeyRecord[], timeZone: string): McpKeyRowView[] {
  return records.map((r) => ({
    id: r.id,
    shortId: shortKeyRowId(r.id),
    created: zonedDate(r.createdAt, timeZone),
    createdIso: r.createdAt,
    revoked: r.revokedAt === null ? null : zonedDateTime(r.revokedAt, timeZone),
    badge: r.revokedAt === null ? "key_active" : "key_revoked",
    canRevoke: r.revokedAt === null,
  }));
}

/** The line above the key list. */
export function keysSentence(rows: McpKeyRowView[]): string {
  const active = rows.filter((r) => r.canRevoke).length;
  const revoked = rows.length - active;
  if (rows.length === 0) return "No MCP key yet. Create one to connect Kiro to this workspace.";
  const a = active === 0 ? "No active key" : "One active key";
  const r = revoked === 0 ? "" : revoked === 1 ? ", 1 revoked" : `, ${revoked} revoked`;
  return `${a}${r}.`;
}

export const INTEGRATION_RESULTS: Record<string, { kind: "status" | "alert"; text: string }> = {
  "key-revoked": { kind: "status", text: "The key is revoked. The MCP server refuses it from the next call on and says the owner revoked it." },
  "key-not-found": { kind: "alert", text: "That key is not an active key of this workspace. It may already be revoked or replaced. Nothing was changed." },
  "key-unavailable": { kind: "alert", text: "The key could not be changed right now. Nothing was changed. Try again in a moment." },
  // CR2-R30.4: the key is shown once on this tab by the Create key button's script, never on a page of its own.
  "key-needs-script": {
    kind: "alert",
    text: "No key was made. The new key is shown once on this tab, and that needs JavaScript in this browser. Turn it on, reload the page and choose Create key again.",
  },
};

/** The notice for `?saved=` or `?error=`; unknown codes show nothing (no URL text is ever shown). */
export function integrationsNotice(q: { saved?: string; error?: string }): { kind: "status" | "alert"; text: string } | null {
  for (const code of [q.error, q.saved]) if (code && Object.hasOwn(INTEGRATION_RESULTS, code)) return INTEGRATION_RESULTS[code];
  return null;
}

/** Where the key routes send the owner back to, with the result code. */
const RESULT_ERRORS = { not_found: "key-not-found", unavailable: "key-unavailable", needs_script: "key-needs-script" } as const;

export const integrationsResultHref = (result: "revoked" | keyof typeof RESULT_ERRORS): string =>
  result === "revoked" ? adminTabHref("integrations", { saved: "key-revoked" }) : adminTabHref("integrations", { error: RESULT_ERRORS[result] });

/**
 * "How Kiro connects": the Power's server entry (power/mcp.json) with environment references only. The key is never written
 * into the file: Kiro reads it from AP_MCP_KEY where it runs.
 */
export const MCP_JSON_SNIPPET = JSON.stringify(
  {
    mcpServers: {
      "action-potential": {
        type: "stdio",
        command: "node",
        args: ["--experimental-strip-types", "${AP_HOME}/mcp/main.ts"],
        env: { MCP_KEY: "${AP_MCP_KEY}", DATABASE_URL: "${AP_DATABASE_URL}", APP_BASE_URL: "${AP_APP_BASE_URL}" },
      },
    },
  },
  null,
  2,
);

export const CONNECT_STEPS = [
  "Create a key here and copy it. It is shown once.",
  "Where Kiro runs, set AP_MCP_KEY to the key, and the other AP_ values the guide lists. Approve them in Kiro's MCP settings.",
  "Add the server entry below to Kiro's mcp.json, or install the ActionPotential Power, which holds the same entry.",
  "Never paste the key itself into mcp.json or a chat.",
];
