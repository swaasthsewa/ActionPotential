// The Kiro Lab sandbox (CR-01 task 42.2; CR1-R45.2, CR1-R45.3, AC-R19, AC-R22). Postgres side of POST /api/lab/mcp-run.
//
// The sandbox is a demo copy that no persona owns: the owner persona's plan (planDemoCopy, so the seed's events, captures,
// stalled deal and dashboard cases, including the withdrawn Ananya Rao) written by the demo store, in Sandbox_Mode, with
// demo_expires_at set. It has no user and no session, so nobody can sign in to it, and the demo purge removes it like any
// expired demo copy (migration 0031's purge_demo_workspace).
//
// Finding it needs no read across workspaces: its workspace id and its MCP key are derived from CONSENT_MASTER_KEY and the UTC
// day (labSandboxIds), so the run opens the one workspace it may use, under forced RLS. A sandbox is reused for 24 hours from
// the moment it was made: the run looks at the sandbox of the previous UTC day, then today's, and makes today's only when
// neither can still be used. Its demo_expires_at is one hour after those 24 hours, so a run that started just before the end
// never meets the purge.
//
// The MCP key is stored as an owner-made key is: only its SHA-256 hash, in public_tokens (kind mcp_key), with expires_at. The
// in-process call presents the key to the MCP_Server, which checks it against that stored hash (createLabKeyStore) before it
// runs any tool, and the tools run on the same ports as the stdio server (createPgMcpScope in mcp/pg-adapters.ts).
import { createHmac, randomUUID } from "node:crypto";
import type { PgTx } from "../platform/tenancy/pg-tx.ts";
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { recordAudit } from "../platform/audit/index.ts";
import { systemNow } from "../platform/clock/index.ts";
import { hashToken } from "../platform/security/tokens.ts";
import { MCP_KEY_PREFIX, type McpKeyStore } from "../modules/mcp-key/index.ts";
import { planDemoCopy, type DemoCopyPlan } from "../modules/demo/index.ts";
import { createPgDemoStore } from "../modules/demo/pg-store.ts";
import { lookupOnlyKeys } from "../../mcp/pg-adapters.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

const DAY_MS = 86_400_000;
export const LAB_SANDBOX_HOURS = 24;
/** The purge waits this long after the 24 hours of reuse, so a run in progress at the end still finishes. */
export const LAB_SANDBOX_GRACE_MS = 3_600_000;
/** Added to the seed's workspace name, so the copy reads as the Kiro Lab's wherever it is listed. */
export const LAB_SANDBOX_SUFFIX = " (Kiro Lab sandbox)";
/** The actor of the sandbox's own audit rows: no member made it. */
export const LAB_ACTOR = "kiro_lab";

export interface LabSandboxIds {
  workspaceId: string;
  /** The MCP key, `apmcp_` and 43 characters. Never logged or returned to the browser. */
  key: string;
}

export interface LabSandbox extends LabSandboxIds {
  /** True when an existing sandbox was used, false when this run made it. */
  reused: boolean;
  /** ISO time until which this sandbox is used (24 hours after it was made). */
  usableUntil: string;
}

const hmac = (masterKey: string, label: string): Buffer => createHmac("sha256", masterKey).update(label).digest();

/** The UTC day number of an instant: the sandbox of day n is made on day n and used until 24 hours later. */
export const labWindow = (at: Date): number => Math.floor(at.getTime() / DAY_MS);

/**
 * The workspace id and MCP key of the sandbox of UTC day `window`. Both are HMACs of the master key, so they cannot be guessed
 * from outside and are the same in every Web process. The id has the version 4 and variant bits of a random UUID.
 */
export function labSandboxIds(masterKey: string, window: number): LabSandboxIds {
  const b = hmac(masterKey, `ap-kiro-lab-sandbox:v1:workspace:${window}`).subarray(0, 16);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = b.toString("hex");
  const workspaceId = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  return { workspaceId, key: MCP_KEY_PREFIX + hmac(masterKey, `ap-kiro-lab-sandbox:v1:mcp-key:${window}`).toString("base64url") };
}

/**
 * The sandbox has no user: nobody signs in to it. The demo store's one sign-in call (demo_create_user) is answered here and
 * runs nothing; any other query on this client is refused, so nothing else can slip through it.
 */
const NO_SIGN_IN: Pick<TxClient, "query"> = {
  query: (sql) => (/^SELECT demo_create_user\(/.test(sql) ? Promise.resolve({ rows: [] }) : Promise.reject(new Error("the Kiro Lab sandbox has no sign-in"))),
};

/** The plan of one sandbox: the owner persona's demo copy, under the derived id, named and timed as the Kiro Lab's. */
export function labSandboxPlan(ids: LabSandboxIds, at: Date, masterKey: string): DemoCopyPlan {
  let first = true;
  const plan = planDemoCopy("owner", { clockOffsetDays: 0 }, {
    masterKey,
    system: () => at,
    // planDemoCopy asks for the workspace id first; every later id (events, the member) is random.
    newId: () => {
      if (!first) return randomUUID();
      first = false;
      return ids.workspaceId;
    },
  });
  if (plan.workspace.id !== ids.workspaceId) throw new Error("the Kiro Lab sandbox plan did not take its workspace id");
  return {
    ...plan,
    workspace: { ...plan.workspace, name: `${plan.workspace.name}${LAB_SANDBOX_SUFFIX}`, demoExpiresAt: new Date(at.getTime() + LAB_SANDBOX_HOURS * 3_600_000 + LAB_SANDBOX_GRACE_MS).toISOString() },
  };
}

/** The sandbox's demo_expires_at, or null when the workspace does not exist (never made, or purged). */
async function expiresAt(client: TxClient, workspaceId: string): Promise<Date | null> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const row = rowsOf(await tx.query("SELECT demo_expires_at FROM workspaces WHERE id = $1::uuid AND sandbox AND demo_expires_at IS NOT NULL", [workspaceId]))[0];
    if (!row) return null;
    const v = row.demo_expires_at;
    return v instanceof Date ? v : new Date(String(v));
  });
}

const usableUntil = (expires: Date): Date => new Date(expires.getTime() - LAB_SANDBOX_GRACE_MS);
const isUniqueViolation = (e: unknown): boolean => (e as { code?: unknown })?.code === "23505";

export interface LabSandboxDeps {
  /** The Web process's transaction factory (workspaceTx in src/web-data.ts), or a test's createPgTx. */
  tx: PgTx;
  masterKey: string;
  system?: () => Date;
}

/** Writes the sandbox and its MCP key in one workspace transaction: a failure part-way leaves nothing. */
async function createLabSandbox(d: LabSandboxDeps, ids: LabSandboxIds, at: Date): Promise<Date> {
  const plan = labSandboxPlan(ids, at, d.masterKey);
  const expires = new Date(plan.workspace.demoExpiresAt);
  await d.tx.runner.run(ids.workspaceId, async () => {
    await createPgDemoStore(d.tx.client, NO_SIGN_IN, { masterKey: d.masterKey }).create(plan);
    await withWorkspace(d.tx.client, ids.workspaceId, async (tx) => {
      await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id, expires_at) VALUES ($1::uuid, $2, 'mcp_key', $1::uuid, $3::timestamptz)", [
        ids.workspaceId,
        hashToken(ids.key),
        expires.toISOString(),
      ]);
      // As an owner-made key: the row says a key was made, never the key or its hash.
      await recordAudit(tx, { workspaceId: ids.workspaceId, clockOffsetDays: 0 }, { actor: LAB_ACTOR, action: "mcp_key.create", entity: "workspace", entityId: ids.workspaceId, after: { created: true, replaced: false } }, () => at);
    });
  });
  return expires;
}

/**
 * The sandbox to run the prompt in: yesterday's while it is within its 24 hours, else today's, made now when it does not exist.
 * Two runs that make today's at the same moment both end up using the one that was written first.
 */
export async function ensureLabSandbox(d: LabSandboxDeps): Promise<LabSandbox> {
  const at = (d.system ?? systemNow)();
  const today = labWindow(at);
  for (const w of [today - 1, today]) {
    const ids = labSandboxIds(d.masterKey, w);
    const expires = await expiresAt(d.tx.client, ids.workspaceId);
    if (expires && usableUntil(expires).getTime() > at.getTime()) return { ...ids, reused: true, usableUntil: usableUntil(expires).toISOString() };
  }
  const ids = labSandboxIds(d.masterKey, today);
  try {
    const expires = await createLabSandbox(d, ids, at);
    return { ...ids, reused: false, usableUntil: usableUntil(expires).toISOString() };
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    const expires = await expiresAt(d.tx.client, ids.workspaceId);
    if (!expires) throw e;
    return { ...ids, reused: true, usableUntil: usableUntil(expires).toISOString() };
  }
}

/**
 * The MCP key check for the sandbox: the presented key's hash must be the sandbox's stored, unexpired, unrevoked mcp_key row.
 * It reads inside the sandbox's own workspace scope only. Lookup only, as on the stdio server: it never makes a key.
 */
export function createLabKeyStore(client: TxClient, workspaceId: string): McpKeyStore {
  return lookupOnlyKeys({
    resolve: (hash) =>
      withWorkspace(client, workspaceId, async (tx) => {
        const found = rowsOf(
          await tx.query(
            "SELECT 1 FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'mcp_key' AND token_hash = $2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())",
            [workspaceId, hash],
          ),
        );
        return found.length > 0 ? { workspaceId } : null;
      }),
    replace: () => Promise.reject(new Error("the Kiro Lab key store makes no keys")),
  });
}
