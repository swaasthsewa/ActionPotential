// The POST actions behind /api/campaigns, /api/campaigns/[id]/waves and /api/exports/[kind] (CR-02 W2-H1 to W2-H3). Pure
// flow over injected deps, so the routes stay thin and the rules are unit tested. Each answers the Location of a 303 with a
// fixed ?error= or ?done= code, or the CSV file. Owner only: a staff member is sent to the page, which shows the refusal.
import type { WorkspaceContext } from "../platform/clock/index.ts";
import type { OwnNumbers } from "../platform/ai-gateway/draft-guard.ts";
import { isUuid, parseAudienceSpec, parseTemplate, templateProblem, type CampaignAudienceSpec } from "../modules/campaigns/index.ts";
import type { NewCampaign } from "../modules/campaigns/pg-store.ts";
import { launchWave, type LaunchDeps } from "../modules/campaigns/launch.ts";
import { newCampaignQuery } from "./campaigns.ts";
import { runExport, type CsvFile, type ExportDeps, type ExportRequest, isExportKind } from "./exports.ts";

export interface ActionSession {
  workspaceId: string;
  memberId: string;
  role: string;
}

type Get = (k: string) => string | undefined;

export interface CreateCampaignDeps {
  ownIdentifiers(workspaceId: string): Promise<OwnNumbers>;
  /** True when the event is one of this workspace's. */
  eventExists(workspaceId: string, eventId: string): Promise<boolean>;
  create(ctx: WorkspaceContext, actor: string, c: NewCampaign): Promise<string>;
}

export async function createCampaignAction(deps: CreateCampaignDeps, session: ActionSession, ctx: WorkspaceContext, get: Get): Promise<string> {
  if (session.role !== "owner") return "/campaigns";
  const spec = parseAudienceSpec(get);
  const channel = spec.ok ? spec.spec.channel : get("channel") === "email" ? "email" : "whatsapp";
  const { name, template } = parseTemplate(get, channel);
  const back = (s: CampaignAudienceSpec | null, error: string): string => `/campaigns/new${newCampaignQuery(s, { name, subject: template.subject, body: template.body }, error)}`;
  if (!spec.ok) return back(null, spec.error);
  if (spec.spec.filter.eventId && !(await deps.eventExists(session.workspaceId, spec.spec.filter.eventId))) return back(spec.spec, "event");
  let own: OwnNumbers | undefined;
  try {
    own = await deps.ownIdentifiers(session.workspaceId);
  } catch {
    own = undefined;
  }
  const problem = templateProblem(name, template, spec.spec.channel, own);
  if (problem) return back(spec.spec, problem.code);
  const id = await deps.create(ctx, session.memberId, { ...spec.spec, name, template });
  return `/campaigns/${id}?done=created`;
}

export async function launchWaveAction(deps: LaunchDeps, session: ActionSession, ctx: WorkspaceContext, campaignId: string, get: Get): Promise<string> {
  if (!isUuid(campaignId)) return "/campaigns";
  if (session.role !== "owner") return `/campaigns/${campaignId}`;
  const page = `/campaigns/${campaignId}`;
  const raw = get("wave") ?? "";
  const wave = /^\d{1,4}$/.test(raw) ? Number(raw) : 0;
  const r = await launchWave(deps, { campaignId, wave, actor: session.memberId }, ctx);
  if (r.ok) return r.already ? `${page}?done=already&wave=${r.wave}` : `${page}?done=launched&wave=${r.wave}&drafted=${r.drafted}`;
  if (r.code === "not_found") return "/campaigns?error=not_found";
  return `${page}?error=${r.code}`;
}

export interface ExportSpecDeps {
  /** The campaign's audience spec, or null when it is not a campaign of this workspace. */
  campaignSpec(workspaceId: string, id: string): Promise<CampaignAudienceSpec | null>;
}

export type ExportAnswer = { file: CsvFile } | { status: 403 | 404; text: string } | { location: string };

/** The export a form asks for: people, pipeline, or an audience (a campaign's, or a filter's from /campaigns/new). */
export async function exportAction(deps: ExportDeps & ExportSpecDeps, session: ActionSession, kind: string, get: Get): Promise<ExportAnswer> {
  if (!isExportKind(kind)) return { status: 404, text: "There is no such export." };
  if (session.role !== "owner") return { status: 403, text: "Only the owner can download exports." };
  let req: ExportRequest;
  if (kind === "audience") {
    const campaign = get("campaign");
    if (campaign !== undefined && campaign !== "") {
      const spec = isUuid(campaign) ? await deps.campaignSpec(session.workspaceId, campaign) : null;
      if (!spec) return { location: "/campaigns?error=not_found" };
      req = { kind, spec };
    } else {
      const spec = parseAudienceSpec(get);
      if (!spec.ok) return { location: `/campaigns/new?error=${spec.error}` };
      req = { kind, spec: spec.spec };
    }
  } else req = { kind };
  const r = await runExport(deps, session, req);
  return r.ok ? { file: r.file } : { status: 403, text: "Only the owner can download exports." };
}
