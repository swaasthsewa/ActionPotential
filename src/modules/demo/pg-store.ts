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
import type { SeedCapture, SeedStalledDeal } from "../../../seed/index.ts";
import { normaliseEmail, normalisePhone } from "../identity/index.ts";
import { upsertOrganisation } from "../people/organisations.ts";
import type { DemoCopyPlan, DemoStore } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** The demo business's grievance contact: a reserved .test address, so imports and events work at once (AC-R14.5). */
export const DEMO_GRIEVANCE_CONTACT = "grievance@sharma-supplies.test";

const DAY_MS = 86_400_000;

/**
 * The conversation behind the stalled deal (seed history), oldest first, six days apart and ending at the last interaction.
 * The last line is theirs and is not a no (clear_no = false).
 */
export function dealHistory(d: SeedStalledDeal): { channel: "email" | "whatsapp" | "meeting"; direction: "inbound" | "outbound"; at: string; summary: string }[] {
  const last = new Date(d.lastInteractionAt).getTime();
  const n = d.history.length;
  return d.history.map((h, i) => ({ ...h, at: new Date(last - (n - 1 - i) * 6 * DAY_MS).toISOString() }));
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
            const person = c.savedAsPerson ? await loadSavedCard(tx, w.id, e, c) : null;
            await tx.query(
              `INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, note, status, fields, simulated, person_id)
               VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::timestamptz, $6, 'card_given', $7, 'done', $8::jsonb, true, $9::uuid)`,
              [w.id, e.id, `seed-${e.id.slice(0, 8)}-${i}`, member, `${e.endsOn}T10:00:00Z`, c.hot ? "hot" : "warm", c.note || null, JSON.stringify({ name: c.name, organisation: c.organisation, title: c.title, email: c.email, phone: c.phone }), person],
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
 * A card saved as a Person before the copy was made (seed `savedAsPerson`, AC-R13.7, AC-R46.5): the organisation, the person
 * with the card's email and phone (normalised as identities hold them), the card text as a Source_Item (kind capture) and the
 * capture on their Timeline with it as Evidence. No Basis is recorded: the card says nothing about consent to messages.
 */
async function loadSavedCard(tx: TxClient, ws: string, e: DemoCopyPlan["events"][number], c: SeedCapture): Promise<string> {
  const org = await upsertOrganisation(tx, ws, c.organisation);
  const person = String(rowsOf(await tx.query("INSERT INTO people (workspace_id, display_name, title, organisation_id) VALUES ($1::uuid, $2, $3, $4::uuid) RETURNING id", [ws, c.name, c.title, org]))[0].id);
  const ids: [string, string | null][] = [["email", normaliseEmail(c.email)], ["phone", normalisePhone(c.phone)]];
  for (const [kind, value] of ids) {
    if (value) await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, $3, $4)", [ws, person, kind, value]);
  }
  const at = `${e.endsOn}T10:00:00Z`;
  const card = [c.name, c.title, c.organisation, c.email, c.phone, c.note ? `Note: ${c.note}` : null].filter((x): x is string => !!x).join("\n");
  const item = String(rowsOf(await tx.query("INSERT INTO source_items (workspace_id, kind, occurred_at, author_label, text) VALUES ($1::uuid, 'capture', $2::timestamptz, $3, $4) RETURNING id", [ws, at, `${e.name}, card of ${c.name}`, card]))[0].id);
  await tx.query("INSERT INTO interactions (workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary) VALUES ($1::uuid, $2::uuid, $3::uuid, 'capture', 'met', $4::timestamptz, $5)", [
    ws,
    person,
    item,
    at,
    `Card given at ${e.name}${c.note ? `: ${c.note}` : ""}`,
  ]);
  return person;
}

/**
 * The owner copy's stalled deal (seed: "Went quiet after the price, 4 months ago, score 82"): the organisation, the person with
 * their email, the conversation with the last reply assessed as not a no, the open Opportunity with its stall reason, and an
 * import_existing_conversation receipt, so the Consent_Gate allows a revival on email.
 */
async function loadStalledDeal(tx: TxClient, app: TxClient, plan: DemoCopyPlan, member: string, d: SeedStalledDeal, masterKey: string): Promise<void> {
  const ws = plan.workspace.id;
  const ctx = { workspaceId: ws, clockOffsetDays: 0 };
  const org = await upsertOrganisation(tx, ws, d.organisation);
  const person = String(rowsOf(await tx.query("INSERT INTO people (workspace_id, display_name, organisation_id) VALUES ($1::uuid, $2, $3::uuid) RETURNING id", [ws, d.person, org]))[0].id);
  await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [ws, person, normaliseEmail(d.email)]);
  await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'phone', $3)", [ws, person, normalisePhone(d.phone)]);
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
    // The seeded reason is the reading the Simulator gives for this history (tests/unit/simulator-stall-reason.test.ts), so it is
    // labelled Simulated like one (CR1-R14.1).
    "INSERT INTO opportunities (workspace_id, person_id, organisation_id, stage, value_minor, currency, last_activity_at, stall_reason, stall_reason_simulated) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'INR', $6::timestamptz, $7, true)",
    [ws, person, org, d.stage, d.valueQuoted * 100, d.lastInteractionAt, d.stallReason],
  );
  const consent = createPgConsentStore(app);
  const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys: createKeyService(masterKey), signingKeyId: plan.workspace.signingKeyId }), ledger: createLedger({ store: consent }), store: consent });
  // The deal was talked over by mail and on WhatsApp, so the earlier conversation is a Basis on both channels (AC-R36.7), each
  // limited to that conversation, and the Consent_Gate decides each Draft as usual (AC-R46.7: revive and open in WhatsApp).
  await recorder.recordImportedConversation(
    { personId: person, channel: "email", noticeVersion: "v1", conversationRef: "seed:mailbox:catalogue-for-the-new-term", subject: "catalogue for the new term", capturedBy: member, personal: { name: d.person, email: d.email } },
    ctx,
  );
  if (d.history.some((h) => h.channel === "whatsapp")) {
    await recorder.recordImportedConversation(
      { personId: person, channel: "whatsapp", noticeVersion: "v1", conversationRef: "seed:whatsapp:kabir-mehta", subject: `WhatsApp chat with ${d.person}`, capturedBy: member, personal: { name: d.person, phone: d.phone } },
      ctx,
    );
  }
}
