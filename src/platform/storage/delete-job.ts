// The storage_delete job (CR-02 W3-L3, CR2-R37.1): deletes one uploaded object from S3 after the row that held its key let it
// go. Migration 0048's captures_drop_upload trigger enqueues it in the same transaction that drops a card photo or a voice note
// (card confirm, nameless review, the 7-day photo purge, the voice job, deleting a capture), so the object goes once the change
// has committed, and a failed delete is retried by the job queue. The bucket's raw/ lifecycle rule is the backstop.
import { staged, type StagedHandler } from "../jobs/index.ts";
import type { StoragePort } from "../ports/index.ts";
import { isRawKeyOf } from "./raw-keys.ts";

export const STORAGE_DELETE_QUEUE = "storage_delete";

export interface StorageDeleteDeps {
  /** Late-bound, like the Worker's other ports: the storage port compose selected. */
  storage: () => StoragePort | undefined;
}

/**
 * The Worker handler for STORAGE_DELETE_QUEUE. The payload's key must be a raw upload key of the job's own workspace; any
 * other payload is dropped without a call (a job cannot delete another workspace's object). Deleting an object that is already
 * gone succeeds, so a retry is harmless. Without S3 (the Simulator holds no uploaded objects) there is nothing to delete.
 */
export function storageDeleteHandler(deps: StorageDeleteDeps): StagedHandler {
  // Staged (W3-L1): the S3 call runs with no job transaction open.
  return staged(async (job) => {
    const key = job.payload.key;
    if (!isRawKeyOf(key, job.workspaceId)) return;
    const storage = deps.storage();
    if (!storage) throw new Error("storage port is not ready");
    if (storage.kind !== "s3") return;
    await storage.delete(key);
  });
}
