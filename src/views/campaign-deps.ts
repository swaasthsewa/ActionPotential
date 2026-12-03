// Web wiring for the campaign and export pages and routes (CR-02 W2-H1 to W2-H4). UNVERIFIED under Next.js; the logic is in
// src/modules/campaigns and src/views/{campaigns,exports,export-print}.ts, unit tested. Every store is built on the Web
// process's transaction factory (workspaceTx in src/web-data.ts), so a launch or an export is one workspace transaction and the
// contracts it calls (eligibleAudience, composeDraft) join it: src/web-data.ts wires both on the same factory.
import { workspaceTx } from "../web-data.ts";
import { withWorkspace } from "../platform/tenancy/index.ts";
import { now, type WorkspaceContext } from "../platform/clock/index.ts";
import { eligibleAudience } from "../modules/consent/contracts.ts";
import { composeDraft } from "../modules/drafts/contracts.ts";
import { ownIdentifiers } from "../ops/contracts.ts";
import { loadWorkspaceContext } from "../modules/scheduler-jobs/pg-store.ts";
import { audienceFilter } from "../modules/campaigns/index.ts";
import { createPgLaunchStore } from "../modules/campaigns/pg-store.ts";
import type { LaunchDeps } from "../modules/campaigns/launch.ts";
import { audienceRows, dayText, type ExportDeps } from "./exports.ts";
import { readPeopleNames, readPeopleRows, readPipelineRows, recordExportAudit } from "./export-store.ts";

/** The workspace context (clock offset) of the signed-in workspace. */
export async function campaignContext(workspaceId: string): Promise<WorkspaceContext> {
  const ctx = await loadWorkspaceContext((await workspaceTx()).client, workspaceId);
  return { workspaceId: ctx.workspaceId, clockOffsetDays: ctx.clockOffsetDays };
}

export async function launchDeps(): Promise<LaunchDeps> {
  const tx = await workspaceTx();
  return {
    inTransaction: (ws, fn) => tx.runner.run(ws, fn),
    store: createPgLaunchStore(tx.client),
    audience: eligibleAudience,
    compose: composeDraft,
    ownIdentifiers,
  };
}

export async function exportDeps(ctx: WorkspaceContext): Promise<ExportDeps> {
  const tx = await workspaceTx();
  const scoped = <T>(ws: string, fn: (q: typeof tx.client) => Promise<T>): Promise<T> => withWorkspace(tx.client, ws, fn);
  return {
    inTransaction: (ws, fn) => tx.runner.run(ws, fn),
    people: (ws) => scoped(ws, (q) => readPeopleRows(q, ws)),
    pipeline: (ws) => scoped(ws, (q) => readPipelineRows(q, ws)),
    audience: async (ws, spec) => {
      const a = await eligibleAudience(audienceFilter(spec), ctx);
      const names = await scoped(ws, (q) => readPeopleNames(q, ws, [...a.eligible.map((p) => p.id), ...a.excluded.map((x) => x.personId)]));
      return audienceRows(a, names);
    },
    audit: (ws, actor, kind, rows) => scoped(ws, (q) => recordExportAudit(q, ctx, actor, kind, rows)),
    today: async () => dayText(now(ctx).toISOString()),
  };
}
