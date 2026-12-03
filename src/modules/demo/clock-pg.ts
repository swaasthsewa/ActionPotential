// The demo action that moves a demo copy's Clock (CR-02 W2-K4; CR2-R31.1, CR2-P11). The one writer of
// workspaces.clock_offset_days in the App. ap_app already holds UPDATE on its own workspaces row (0001, forced RLS), so no
// migration is needed; the rules live here:
//   1. one workspace transaction (withWorkspace), the row read FOR UPDATE so two presses never lose a step;
//   2. refused unless the row is a live demo copy (demo_expires_at set and in the future; 0010 makes that column immutable,
//      so a real workspace can never become one);
//   3. the new offset is planned by planClockMove (bounded by MAX_DEMO_OFFSET_DAYS);
//   4. the transaction-local setting app.demo_action = 'demo_clock' is set just before the UPDATE and cleared just after, so
//      W3-L6's trigger (0045) can allow exactly this update and refuse any other change of the column;
//   5. the UPDATE repeats the live-demo condition, and one audit row (demo.clock, before and after offsets) is written in the
//      same transaction.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { DEMO_ACTION_SETTING, DEMO_CLOCK_ACTION, DEMO_CLOCK_AUDIT_ACTION, planClockMove, type DemoClockRefusal } from "./clock.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const countOf = (r: unknown): number => Number((r as { rowCount?: number | null })?.rowCount ?? 0);

export type DemoClockResult = { ok: true; before: number; offset: number; changed: boolean } | { ok: false; code: DemoClockRefusal };

/**
 * Moves the Clock of the signed-in member's demo copy by one pill (`plus_14`, `plus_30` or `reset`). `actor` is the member
 * (members.id) the audit row names. Refused with a fixed code outside a live demo copy, for an unknown move, or past the bound;
 * nothing is changed then. Pressing Reset at 0 changes nothing and writes no audit row.
 */
export async function setDemoClockOffset(client: TxClient, workspaceId: string, move: unknown, actor: string): Promise<DemoClockResult> {
  return withWorkspace<DemoClockResult>(client, workspaceId, async (tx) => {
    const row = rowsOf(
      await tx.query(
        "SELECT clock_offset_days, (demo_expires_at IS NOT NULL AND demo_expires_at > now()) AS live_demo FROM workspaces WHERE id = $1::uuid FOR UPDATE",
        [workspaceId],
      ),
    )[0];
    if (!row || row.live_demo !== true) return { ok: false, code: "not_demo" } as const;
    const before = Number(row.clock_offset_days);
    const plan = planClockMove(before, move);
    if (!plan.ok) return plan;
    if (plan.offset === before) return { ok: true, before, offset: before, changed: false } as const;
    await tx.query("SELECT set_config($1, $2, true)", [DEMO_ACTION_SETTING, DEMO_CLOCK_ACTION]);
    const r = await tx.query(
      "UPDATE workspaces SET clock_offset_days = $2::int WHERE id = $1::uuid AND demo_expires_at IS NOT NULL AND demo_expires_at > now()",
      [workspaceId, plan.offset],
    );
    await tx.query("SELECT set_config($1, '', true)", [DEMO_ACTION_SETTING]);
    if (countOf(r) !== 1) return { ok: false, code: "not_demo" } as const;
    await recordAudit(tx, { workspaceId, clockOffsetDays: before }, {
      actor,
      action: DEMO_CLOCK_AUDIT_ACTION,
      entity: "workspace",
      entityId: workspaceId,
      before: { clockOffsetDays: before },
      after: { clockOffsetDays: plan.offset, move: String(move) },
    });
    return { ok: true, before, offset: plan.offset, changed: true } as const;
  });
}

/** The copy's current offset, for the pills' sentence on /demo. */
export async function demoClockOffset(client: TxClient, workspaceId: string): Promise<number> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const row = rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [workspaceId]))[0];
    const n = Number(row?.clock_offset_days ?? 0);
    return Number.isInteger(n) ? n : 0;
  });
}
