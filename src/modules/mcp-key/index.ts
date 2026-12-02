// MCP_Key (task 26.1, AC-R14.4a, OI-6; revoke: original task 34, CR-01 task 52.3, AC-R14.4b, AC-R19.3). Owner only. The key is
// shown once; only its SHA-256 hash is stored. Creating a key replaces the Workspace's active key; revoking one keeps its row
// with revoked_at set, so the MCP_Server can say why it refuses the key. Pure apart from the injected stores.
import { RoleError, requireOwnerPage, type Role } from "../../platform/auth/roles.ts";
import { hashToken, newToken } from "../../platform/security/tokens.ts";

export const MCP_KEY_PREFIX = "apmcp_";

/**
 * The owner page the refusal is checked against. The key is managed on the Integrations tab of /admin now (CR1-R51.2); /settings
 * stays the owner page of record in OWNER_PAGES (it redirects to /admin), so staff are refused either way.
 */
const MCP_KEY_PAGE = "/settings";

export interface McpKeyStore {
  /**
   * Deletes the Workspace's active key, stores the new hash and writes one Audit_Log row, in one transaction.
   * Returns whether a previous key was replaced. Revoked keys are kept.
   */
  replace(workspaceId: string, actor: string, hash: Buffer): Promise<{ replaced: boolean }>;
  /** Finds the Workspace that an active key hash belongs to, without a workspace scope (the MCP_Server's lookup). */
  resolve(hash: Buffer): Promise<{ workspaceId: string } | null>;
  /**
   * True when the hash belongs to a key the owner revoked. Asked only after `resolve` found nothing, so the refusal can say why.
   * A store without it reports every unknown key as not recognised.
   */
  revoked?(hash: Buffer): Promise<boolean>;
}

/** One key as the Integrations tab lists it. Only the row id and dates: the key and its hash never leave the database. */
export interface McpKeyRecord {
  id: string;
  createdAt: string;
  revokedAt: string | null;
}

/** The owner's list and revoke, inside the Workspace's own transaction (the Web process only). */
export interface McpKeyAdminStore {
  /** The Workspace's keys, active first, then newest first. */
  list(workspaceId: string): Promise<McpKeyRecord[]>;
  /**
   * Sets revoked_at on the active key `keyId` and writes one Audit_Log row, in one transaction. False when the key is not this
   * Workspace's active key (already revoked, replaced or unknown), and then nothing is written.
   */
  revoke(workspaceId: string, actor: string, keyId: string): Promise<{ revoked: boolean }>;
}

export type CreateMcpKeyResult =
  | { ok: true; key: string; replaced: boolean; notice: string }
  | { ok: false; message: string };

export const MCP_KEY_NOTICE = "Copy this key now. It is shown once and cannot be shown again. Creating a new key stops the old one working.";

type Session = { workspaceId: string; role: Role; userId: string };

function ownerRefusal(role: Role): string | null {
  try {
    requireOwnerPage(role, MCP_KEY_PAGE);
    return null;
  } catch (e) {
    if (e instanceof RoleError) return e.message;
    throw e;
  }
}

export async function createMcpKey(store: McpKeyStore, session: Session): Promise<CreateMcpKeyResult> {
  const refused = ownerRefusal(session.role);
  if (refused !== null) return { ok: false, message: refused };
  const key = MCP_KEY_PREFIX + newToken().token;
  const { replaced } = await store.replace(session.workspaceId, session.userId, hashToken(key));
  return { ok: true, key, replaced, notice: MCP_KEY_NOTICE };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RevokeMcpKeyResult = { ok: true } | { ok: false; reason: "owner_only" | "not_found"; message: string };

export const KEY_NOT_FOUND_MESSAGE = "That key is not an active key of this workspace. It may already be revoked or replaced.";

/** The owner revokes one active key (original task 34). The MCP_Server refuses it from the next call on. */
export async function revokeMcpKey(store: McpKeyAdminStore, session: Session, keyId: string): Promise<RevokeMcpKeyResult> {
  const refused = ownerRefusal(session.role);
  if (refused !== null) return { ok: false, reason: "owner_only", message: refused };
  if (!UUID.test(keyId)) return { ok: false, reason: "not_found", message: KEY_NOT_FOUND_MESSAGE };
  const { revoked } = await store.revoke(session.workspaceId, session.userId, keyId.toLowerCase());
  return revoked ? { ok: true } : { ok: false, reason: "not_found", message: KEY_NOT_FOUND_MESSAGE };
}

const wellFormed = (presented: string): boolean => presented.startsWith(MCP_KEY_PREFIX) && presented.length <= 200;

/** The Workspace id for a presented key, or null. Only the hash is compared. */
export async function verifyMcpKey(store: McpKeyStore, presented: string): Promise<{ workspaceId: string } | null> {
  if (!wellFormed(presented)) return null;
  return store.resolve(hashToken(presented));
}

export type McpKeyCheck = { ok: true; workspaceId: string } | { ok: false; reason: "unknown" | "revoked" };

/** As verifyMcpKey, and for a refused key whether the owner revoked it (AC-R19.3: the refusal gives the reason). */
export async function checkMcpKey(store: McpKeyStore, presented: string): Promise<McpKeyCheck> {
  if (!wellFormed(presented)) return { ok: false, reason: "unknown" };
  const hash = hashToken(presented);
  const who = await store.resolve(hash);
  if (who) return { ok: true, workspaceId: who.workspaceId };
  return { ok: false, reason: (await store.revoked?.(hash)) === true ? "revoked" : "unknown" };
}
