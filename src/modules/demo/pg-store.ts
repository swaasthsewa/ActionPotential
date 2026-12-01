// Postgres DemoStore (task 25.2, AC-R13.1, AC-R13.2a, AC-R13.2c, AC-R27.6). Two roles, as for real accounts:
// - the copy's rows (workspace, member, events with their visitor_form tokens, the seed's captures) are written as ap_app in one
//   workspace transaction, so RLS applies;
// - the user and the session go through ap_web_login: demo_create_user (0017) and auth_create_session (0012), the only way to
//   reach users and sessions.
// If the second part fails the copy has no user and is purged when it expires (24 hours).
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { createKeyService } from "../../platform/keys/index.ts";
import { createLedger } from "../consent/ledger/index.ts";
import { createPgConsentStore } from "../consent/ledger/pg-store.ts";
import { createReceiptSigner } from "../consent/receipt/index.ts";
import { createBasisRecorder } from "../consent/gate/basis.ts";
import type { SeedStalledDeal } from "../../../seed/index.ts";
import type { DemoCopyPlan, DemoStore } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** The demo business's grievance contact: a reserved .test address, so imports and events work at once (AC-R14.5). */
export const DEMO_GRIEVANCE_CONTACT = "grievance@sharma-supplies.test";

const DAY_MS = 86_400_000;
const DEAL_EMAIL = "kabir@mehta-stationers.example.com";

/** The conversation behind the stalled deal, oldest first; the last line is theirs and is not a no (clear_no = false). */
export function dealHistory(d: SeedStalledDeal): { channel: "email" | "meeting"; direction: "inbound" | "outbound"; at: string; summary: string }[] {
  const last = new Date(d.lastInteractionAt).getTime();
  const lines = [
    ["inbound", "Asked for notebooks and art kits for 12 branches"],
    ["outbound", "Sent the catalogue and the bulk price list"],
    ["inbound", "Asked about delivery to the branches"],
    ["outbound", "Confirmed delivery in two lots"],
    ["inbound", "Asked for a sample set"],
    ["outbound", "Sent the sample set"],
    ["inbound", "Liked the samples and asked for a final quote"],
    ["outbound", "Quoted Rs 4,00,000 for the full order"],
    ["outbound", "Asked if the quote works for them"],
    ["inbound", "Said they will review the quote with their partner"],
  ] as const;
  const out: { channel: "email" | "meeting"; direction: "inbound" | "outbound"; at: string; summary: string }[] = [];
  const total = d.messageCount + d.meetingCount;
  let m = 0;
  for (let i = 0; i < total; i++) {
    const at = new Date(last - (total - 1 - i) * 6 * DAY_MS).toISOString();
    // Meetings sit in the middle of the conversation; the newest entry is always their last message.
    if (i > 1 && i % 4 === 2 && out.filter((x) => x.channel === "meeting").length < d.meetingCount) {
      out.push({ channel: "meeting", direction: "outbound", at, summary: "Met at their office to go through the order" });
    } else {
      const [direction, summary] = lines[Math.min(m, lines.length - 1)];
      m++;
      out.push({ channel: "email", direction, at, summary });
    }
  }
  out[out.length - 1] = { ...out[out.length - 1], channel: "email", direction: "inbound", at: d.lastInteractionAt, summary: lines[lines.length - 1][1] };
  return out;
}

export function createPgDemoStore(app: TxClient, auth: Pick<TxClient, "query">, opts: { masterKey?: string } = {}): DemoStore {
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
        if (plan.stalledDeal && opts.masterKey) await loadStalledDeal(tx, app, plan, member, plan.stalledDeal, opts.masterKey);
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

/**
 * The owner copy's stalled deal (seed: "Went quiet after the price, 4 months ago, score 82"): the organisation, the person with
 * their email, the conversation with the last reply assessed as not a no, the open Opportunity with its stall reason, and an
 * import_existing_conversation receipt, so the Consent_Gate allows a revival on email.
 */
async function loadStalledDeal(tx: TxClient, app: TxClient, plan: DemoCopyPlan, member: string, d: SeedStalledDeal, masterKey: string): Promise<void> {
  const ws = plan.workspace.id;
  const ctx = { workspaceId: ws, clockOffsetDays: 0 };
  const org = String(rowsOf(await tx.query("INSERT INTO organisations (workspace_id, name) VALUES ($1::uuid, $2) RETURNING id", [ws, d.organisation]))[0].id);
  const person = String(rowsOf(await tx.query("INSERT INTO people (workspace_id, display_name, organisation_id) VALUES ($1::uuid, $2, $3::uuid) RETURNING id", [ws, d.person, org]))[0].id);
  await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [ws, person, DEAL_EMAIL]);
  for (const h of dealHistory(d)) {
    await tx.query("INSERT INTO interactions (workspace_id, person_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, $3, $4, $5::timestamptz, $6, $7)", [
      ws,
      person,
      h.channel,
      h.direction,
      h.at,
      h.summary,
      h.direction === "inbound" ? false : null,
    ]);
  }
  await tx.query(
    "INSERT INTO opportunities (workspace_id, person_id, organisation_id, stage, value_minor, currency, last_activity_at, stall_reason) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'INR', $6::timestamptz, $7)",
    [ws, person, org, d.stage, d.valueQuoted * 100, d.lastInteractionAt, d.stallReason],
  );
  const consent = createPgConsentStore(app);
  const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys: createKeyService(masterKey), signingKeyId: plan.workspace.signingKeyId }), ledger: createLedger({ store: consent }), store: consent });
  await recorder.recordImportedConversation(
    { personId: person, channel: "email", noticeVersion: "v1", conversationRef: "seed:mailbox:catalogue-for-the-new-term", subject: "catalogue for the new term", capturedBy: member, personal: { name: d.person, email: DEAL_EMAIL } },
    ctx,
  );
}
