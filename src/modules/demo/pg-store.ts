// Postgres DemoStore (task 25.2, AC-R13.1, AC-R13.2a, AC-R13.2c, AC-R27.6). Two roles, as for real accounts:
// - the copy's rows (workspace, member, events with their visitor_form tokens, the seed's captures) are written as ap_app in one
//   workspace transaction, so RLS applies;
// - the user and the session go through ap_web_login: demo_create_user (0017) and auth_create_session (0012), the only way to
//   reach users and sessions.
// If the second part fails the copy has no user and is purged when it expires (24 hours).
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import type { DemoCopyPlan, DemoStore } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** The demo business's grievance contact: a reserved .test address, so imports and events work at once (AC-R14.5). */
export const DEMO_GRIEVANCE_CONTACT = "grievance@sharma-supplies.test";

export function createPgDemoStore(app: TxClient, auth: Pick<TxClient, "query">): DemoStore {
  return {
    async create(plan: DemoCopyPlan) {
      const w = plan.workspace;
      await withWorkspace(app, w.id, async (tx) => {
        await tx.query(
          "INSERT INTO workspaces (id, name, sandbox, signing_key_id, timezone, demo_expires_at, grievance_contact, clock_offset_days) VALUES ($1::uuid, $2, true, $3, $4, $5::timestamptz, $6, 0)",
          [w.id, w.name, w.signingKeyId, w.timezone, w.demoExpiresAt, DEMO_GRIEVANCE_CONTACT],
        );
        const member = String(rowsOf(await tx.query("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3) RETURNING id", [w.id, plan.member.userId, plan.member.role]))[0].id);
        for (const e of plan.events) {
          await tx.query(
            `INSERT INTO events (id, workspace_id, name, kind, venue, starts_on, ends_on, notice_version, notice_text, qr_token_hash)
             VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::date, $7::date, $8, $9, $10)`,
            [e.id, w.id, e.name, e.kind, e.venue, e.startsOn, e.endsOn, e.noticeVersion, e.noticeText, e.tokenHash],
          );
          await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'visitor_form', $3::uuid)", [w.id, e.tokenHash, e.id]);
          // The seed's booth captures arrive already read (Simulated), so the capture review list and Event summary have content.
          for (const [i, c] of e.captures.entries()) {
            await tx.query(
              `INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, note, status, fields, simulated)
               VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::timestamptz, $6, 'card_given', $7, 'done', $8::jsonb, true)`,
              [w.id, e.id, `seed-${e.id.slice(0, 8)}-${i}`, member, `${e.endsOn}T10:00:00Z`, c.hot ? "hot" : "warm", c.note || null, JSON.stringify({ name: c.name, organisation: c.organisation, title: c.title, email: c.email, phone: c.phone })],
            );
          }
        }
        await recordAudit(tx, { workspaceId: w.id, clockOffsetDays: 0 }, { actor: member, action: "demo.create", entity: "workspace", entityId: w.id, before: null, after: { persona: plan.persona, events: plan.events.length } });
      });
      await auth.query("SELECT demo_create_user($1::uuid, $2, $3::uuid)", [plan.member.userId, plan.member.email, w.id]);
    },
    async createSession(userId, tokenHash, expiresAt) {
      await auth.query("SELECT auth_create_session($1::uuid, $2, $3::timestamptz)", [userId, tokenHash, expiresAt.toISOString()]);
    },
  };
}

/** True when the workspace is a live Demo_Copy; demo actions run only there. */
export async function isDemoCopy(client: TxClient, workspaceId: string): Promise<boolean> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const r = rowsOf(await tx.query("SELECT demo_expires_at > now() AS live FROM workspaces WHERE id = $1::uuid AND demo_expires_at IS NOT NULL", [workspaceId]))[0];
    return r?.live === true;
  });
}

/** The Event a booth visitor signs up at in the demo: the most recent trade show. */
export async function demoBoothEvent(client: TxClient, workspaceId: string): Promise<string | null> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const r = rowsOf(await tx.query("SELECT id FROM events WHERE workspace_id = $1::uuid AND kind = 'trade_show' ORDER BY ends_on DESC NULLS LAST, created_at DESC LIMIT 1", [workspaceId]))[0];
    return r ? String(r.id) : null;
  });
}
