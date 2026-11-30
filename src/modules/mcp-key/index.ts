// MCP_Key (task 26.1, AC-R14.4a, OI-6). Owner only. The key is shown once; only its SHA-256 hash is stored.
// Creating a key replaces the Workspace's previous key. Pure apart from the injected store.
import { RoleError, requireOwnerPage, type Role } from "../../platform/auth/roles.ts";
import { hashToken, newToken } from "../../platform/security/tokens.ts";

export const MCP_KEY_PREFIX = "apmcp_";

export interface McpKeyStore {
  /**
   * Deletes the Workspace's current key, stores the new hash and writes one Audit_Log row, in one transaction.
   * Returns whether a previous key was replaced.
   */
  replace(workspaceId: string, actor: string, hash: Buffer): Promise<{ replaced: boolean }>;
  /** Finds the Workspace that a key hash belongs to, without a workspace scope (the MCP_Server's lookup). */
  resolve(hash: Buffer): Promise<{ workspaceId: string } | null>;
}

export type CreateMcpKeyResult =
  | { ok: true; key: string; replaced: boolean; notice: string }
  | { ok: false; message: string };

export const MCP_KEY_NOTICE = "Copy this key now. It is shown once and cannot be shown again. Creating a new key stops the old one working.";

export async function createMcpKey(store: McpKeyStore, session: { workspaceId: string; role: Role; userId: string }): Promise<CreateMcpKeyResult> {
  try {
    requireOwnerPage(session.role, "/settings");
  } catch (e) {
    if (e instanceof RoleError) return { ok: false, message: e.message };
    throw e;
  }
  const key = MCP_KEY_PREFIX + newToken().token;
  const { replaced } = await store.replace(session.workspaceId, session.userId, hashToken(key));
  return { ok: true, key, replaced, notice: MCP_KEY_NOTICE };
}

/** The Workspace id for a presented key, or null. Only the hash is compared. */
export async function verifyMcpKey(store: McpKeyStore, presented: string): Promise<{ workspaceId: string } | null> {
  if (!presented.startsWith(MCP_KEY_PREFIX) || presented.length > 200) return null;
  return store.resolve(hashToken(presented));
}
