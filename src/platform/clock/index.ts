// The one time source (AC-R27.7, AC-R27.8). Clock-offset seam: every caller passes the workspace context.
export interface WorkspaceContext {
  workspaceId: string;
  clockOffsetDays: number;
}

const DAY_MS = 86_400_000;

export function systemNow(): Date {
  return new Date(Date.now());
}

/** System time plus the workspace's clock_offset_days (0 on the golden path). `system` is injectable for tests. */
export function now(ctx: Pick<WorkspaceContext, "clockOffsetDays">, system: () => Date = systemNow): Date {
  return new Date(system().getTime() + ctx.clockOffsetDays * DAY_MS);
}
