// Postgres store for campaigns (CR-02 W2-H1, W2-H2; migration 0039). Every query runs inside withWorkspace as ap_app, so
// forced row-level security scopes it to the workspace. Writes: a campaign (with one masked audit row), and a wave with its
// member rows (with one audit row of counts only). Reads: the list, one campaign, its waves, the people it already drafted,
// and the draft states for the progress per wave. Nothing here sends anything or writes a draft: drafts come only from
// composeDraft (src/modules/drafts/contracts.ts).
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { filterFromJson, isUuid, MEMBER_REASONS, type Campaign, type CampaignAudienceSpec, type CampaignMember, type CampaignWave, type MemberReason, type Template, type WaveDraftState } from "./index.ts";
import type { LaunchStore, WaveRecord } from "./launch.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const LIST_LIMIT = 200;

const COLS = "c.id, c.workspace_id, c.name, c.filter, c.purpose, c.channel, c.template_subject, c.template_body, c.created_by, c.created_at";

function toCampaign(r: Row): Campaign {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    name: String(r.name),
    filter: filterFromJson(r.filter),
    purpose: r.purpose as Campaign["purpose"],
    channel: r.channel as Campaign["channel"],
    subject: r.template_subject == null ? null : String(r.template_subject),
    body: String(r.template_body),
    createdBy: String(r.created_by),
    createdAt: iso(r.created_at),
  };
}

const toWave = (r: Row): CampaignWave => ({
  wave: Number(r.wave),
  launchedAt: iso(r.launched_at),
  launchedBy: String(r.launched_by),
  drafted: Number(r.drafted),
  excluded: Number(r.excluded),
  queued: Number(r.queued),
});

export interface CampaignListRow {
  campaign: Campaign;
  waves: number;
  drafts: number;
  sent: number;
}

export interface NewCampaign extends CampaignAudienceSpec {
  name: string;
  template: Template;
}

/** Inserts the campaign and its audit row (ids, purpose, channel and which filters are set; never the name or the text). */
export async function createCampaign(client: TxClient, ctx: WorkspaceContext, actor: string, c: NewCampaign): Promise<string> {
  return withWorkspace(client, ctx.workspaceId, async (tx) => {
    const at = now(ctx);
    const row = rowsOf(
      await tx.query(
        "INSERT INTO campaigns (workspace_id, name, filter, purpose, channel, template_subject, template_body, created_by, created_at) " +
          "VALUES ($1::uuid, $2, $3::jsonb, $4, $5, $6, $7, $8::uuid, $9) RETURNING id",
        [ctx.workspaceId, c.name, JSON.stringify(c.filter), c.purpose, c.channel, c.template.subject, c.template.body, actor, at.toISOString()],
      ),
    )[0];
    const id = String(row?.id);
    await recordAudit(tx, ctx, {
      actor,
      action: "campaign.create",
      entity: "campaign",
      entityId: id,
      after: { purpose: c.purpose, channel: c.channel, event: Boolean(c.filter.eventId), tag: c.filter.tag ?? null, stage: c.filter.stage ?? null },
    });
    return id;
  });
}

export async function listCampaigns(client: TxClient, ws: string): Promise<CampaignListRow[]> {
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        `SELECT ${COLS}, ` +
          "(SELECT count(*)::int FROM campaign_waves w WHERE w.workspace_id = c.workspace_id AND w.campaign_id = c.id) AS waves, " +
          "(SELECT count(*)::int FROM drafts d WHERE d.workspace_id = c.workspace_id AND d.campaign_id = c.id) AS drafts, " +
          "(SELECT count(*)::int FROM drafts d WHERE d.workspace_id = c.workspace_id AND d.campaign_id = c.id AND d.sent_confirmed_at IS NOT NULL) AS sent " +
          "FROM campaigns c WHERE c.workspace_id = $1::uuid ORDER BY c.created_at DESC, c.id DESC LIMIT $2",
        [ws, LIST_LIMIT],
      ),
    ).map((r) => ({ campaign: toCampaign(r), waves: Number(r.waves), drafts: Number(r.drafts), sent: Number(r.sent) })),
  );
}

export async function getCampaign(client: TxClient, ws: string, id: string): Promise<Campaign | null> {
  if (!isUuid(id)) return null;
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(await tx.query(`SELECT ${COLS} FROM campaigns c WHERE c.workspace_id = $1::uuid AND c.id = $2::uuid`, [ws, id]))[0];
    return r ? toCampaign(r) : null;
  });
}

export async function campaignWaves(client: TxClient, ws: string, id: string): Promise<CampaignWave[]> {
  if (!isUuid(id)) return [];
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT wave, launched_at, launched_by, drafted, excluded, queued FROM campaign_waves WHERE workspace_id = $1::uuid AND campaign_id = $2::uuid ORDER BY wave",
        [ws, id],
      ),
    ).map(toWave),
  );
}

/** Each wave's drafts and their state now; a draft deleted by an erasure reads as removed (status null). */
export async function waveDraftStates(client: TxClient, ws: string, id: string): Promise<WaveDraftState[]> {
  if (!isUuid(id)) return [];
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT m.wave, d.status, d.sent_confirmed_at FROM campaign_members m LEFT JOIN drafts d ON d.id = m.draft_id AND d.workspace_id = m.workspace_id " +
          "WHERE m.workspace_id = $1::uuid AND m.campaign_id = $2::uuid AND m.eligibility = 'eligible' ORDER BY m.wave",
        [ws, id],
      ),
    ).map((r) => ({
      wave: Number(r.wave),
      status: r.status == null ? null : (String(r.status) as WaveDraftState["status"]),
      sentConfirmedAt: r.sent_confirmed_at == null ? null : iso(r.sent_confirmed_at),
    })),
  );
}

/** The excluded members of one wave by reason, for the wave table. */
export async function waveExclusions(client: TxClient, ws: string, id: string): Promise<{ wave: number; reason: MemberReason; count: number }[]> {
  if (!isUuid(id)) return [];
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT wave, reason, count(*)::int AS n FROM campaign_members WHERE workspace_id = $1::uuid AND campaign_id = $2::uuid AND eligibility = 'excluded' GROUP BY wave, reason ORDER BY wave, reason",
        [ws, id],
      ),
    )
      .filter((r) => (MEMBER_REASONS as readonly string[]).includes(String(r.reason)))
      .map((r) => ({ wave: Number(r.wave), reason: String(r.reason) as MemberReason, count: Number(r.n) })),
  );
}

/** The launch store on a client whose withWorkspace joins the ambient transaction (createPgTx). */
export function createPgLaunchStore(client: TxClient): LaunchStore {
  return {
    lockWaves: (ws, id) =>
      withWorkspace(client, ws, async (tx) => {
        // Transaction-scoped; its key space ("campaign_wave:") is the campaign's own.
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('campaign_wave:' || $1::text, 0))", [id]);
      }),
    campaign: (ws, id) => getCampaign(client, ws, id),
    waves: (ws, id) => campaignWaves(client, ws, id),
    draftedPeople: (ws, id) =>
      withWorkspace(client, ws, async (tx) =>
        new Set(
          rowsOf(await tx.query("SELECT person_id FROM campaign_members WHERE workspace_id = $1::uuid AND campaign_id = $2::uuid AND eligibility = 'eligible'", [ws, id])).map((r) =>
            String(r.person_id),
          ),
        ),
      ),
    recordWave: (w: WaveRecord, members: CampaignMember[], ctx) =>
      withWorkspace(client, ctx.workspaceId, async (tx) => {
        const at = now(ctx).toISOString();
        await tx.query(
          "INSERT INTO campaign_waves (workspace_id, campaign_id, wave, launched_at, launched_by, drafted, excluded, queued) VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6, $7, $8)",
          [ctx.workspaceId, w.campaignId, w.wave, at, w.launchedBy, w.drafted, w.excluded, w.queued],
        );
        if (members.length > 0) {
          await tx.query(
            "INSERT INTO campaign_members (workspace_id, campaign_id, wave, person_id, eligibility, reason, draft_id, recorded_at) " +
              "SELECT $1::uuid, $2::uuid, $3, m.person_id, m.eligibility, m.reason, m.draft_id, $4 " +
              "FROM unnest($5::uuid[], $6::text[], $7::text[], $8::uuid[]) AS m(person_id, eligibility, reason, draft_id)",
            [ctx.workspaceId, w.campaignId, w.wave, at, members.map((m) => m.personId), members.map((m) => m.eligibility), members.map((m) => m.reason), members.map((m) => m.draftId)],
          );
        }
        // Counts only: no person, name or text (CR1-R3.3).
        await recordAudit(tx, ctx, {
          actor: w.launchedBy,
          action: "campaign.launch_wave",
          entity: "campaign",
          entityId: w.campaignId,
          after: { wave: w.wave, drafted: w.drafted, excluded: w.excluded, queued: w.queued },
        });
      }),
  };
}
