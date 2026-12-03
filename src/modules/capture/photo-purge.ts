// The seven-day purge of unconfirmed card photos (CR-01 task 26.2, CR1-R34.4, OD-H = A). A daily Scheduler job per workspace
// (dailyCardPhotoPurge in src/modules/scheduler-jobs/index.ts); the handler runs in the Worker inside the job's workspace
// transaction, so RLS scopes it and the purge and its audit row commit together.
// What it deletes: the photo bytes (captures.image and image_type, or the S3 object of captures.image_key, which migration
// 0048's trigger hands to the storage_delete job; CR2-R37.1) of captures not yet confirmed (reviewed_at IS NULL) taken
// more than 7 days ago on the workspace Clock (AC-R27.7). It keeps the read text, the saved fields and the card regions, so the
// card review still works on the drawn card. One audit row per batch names how many photos went and which captures.
// "Taken" is the earlier of captured_at (from the device) and the row's creation time on the workspace Clock, so a device
// clock set in the future cannot keep a photo past its seven days.
import type { Handler } from "../../platform/jobs/index.ts";
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import type { TxClient } from "../../platform/tenancy/index.ts";
import { CARD_PHOTO_DAYS } from "../consent/retention.ts";

export const CARD_PHOTO_PURGE_QUEUE = "card_photo_purge";
export const CARD_PHOTO_PURGE_ACTOR = "system:card_photo_purge";
/** At most this many photos per run; the next daily run takes the rest. */
export const CARD_PHOTO_PURGE_BATCH = 500;
const DAY_MS = 86_400_000;

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** Deletes the photos due in one workspace and writes one audit row when any went. Returns the purged capture ids. */
export async function purgeUnconfirmedCardPhotos(tx: TxClient, ctx: WorkspaceContext, system?: () => Date): Promise<string[]> {
  const cutoff = new Date(now(ctx, system).getTime() - CARD_PHOTO_DAYS * DAY_MS);
  const ids = rowsOf(
    await tx.query(
      "UPDATE captures SET image = NULL, image_type = NULL WHERE workspace_id = $1::uuid AND id IN (" +
        "SELECT c.id FROM captures c WHERE c.workspace_id = $1::uuid AND (c.image IS NOT NULL OR c.image_key IS NOT NULL) AND c.reviewed_at IS NULL " +
        "AND least(c.captured_at, c.created_at + make_interval(days => $3::int)) < $2::timestamptz ORDER BY c.captured_at, c.id LIMIT $4) RETURNING id",
      [ctx.workspaceId, cutoff.toISOString(), ctx.clockOffsetDays, CARD_PHOTO_PURGE_BATCH],
    ),
  )
    .map((r) => String(r.id))
    .sort();
  if (ids.length > 0) {
    await recordAudit(
      tx,
      ctx,
      {
        actor: CARD_PHOTO_PURGE_ACTOR,
        action: "capture.photo_purge",
        entity: "workspace",
        entityId: ctx.workspaceId,
        before: { photos: ids.length, confirmed: false },
        after: { photos_deleted: ids.length, captures: ids, older_than_days: CARD_PHOTO_DAYS, kept: ["fields", "card regions"] },
      },
      system,
    );
  }
  return ids;
}

export interface CardPhotoPurgeDeps {
  /** System time; the workspace clock offset is applied on top. */
  system?: () => Date;
}

/** The Worker handler for CARD_PHOTO_PURGE_QUEUE. */
export function cardPhotoPurgeHandler(deps: CardPhotoPurgeDeps = {}): Handler {
  return async (job, tx) => {
    const row = rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [job.workspaceId]))[0];
    if (!row) throw new Error("workspace not found");
    await purgeUnconfirmedCardPhotos(tx, { workspaceId: job.workspaceId, clockOffsetDays: Number(row.clock_offset_days ?? 0) }, deps.system);
  };
}
