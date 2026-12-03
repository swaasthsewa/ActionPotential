// The import_receive Worker job (CR-02 W3-L3; CR2-R37.1): reads an import's file from S3 after the browser PUT it there, so
// the Web process never holds an upload. Enqueued by the import store's create() with the key; the logic is receiveImport.
import { staged, type StagedHandler } from "../../platform/jobs/index.ts";
import type { TxClient } from "../../platform/tenancy/index.ts";
import type { DirectUploads } from "../../platform/storage/direct-upload.ts";
import { IMPORT_RECEIVE_QUEUE, receiveImport } from "./index.ts";
import { createPgImportWriteStore } from "./pg-store.ts";

export interface ImportReceiveOptions {
  /** The Worker's client. The handler is staged, so each store call is its own short transaction. */
  client: TxClient;
  /** Late-bound: direct uploads on the storage port compose selected, or null without S3. */
  uploads: () => DirectUploads | null;
}

/**
 * Staged (W3-L1): the S3 read runs with no transaction open; the store's received() then writes in its own short transaction and
 * is idempotent (it acts only while the import is pending), so a retry neither imports twice nor fails.
 */
export function importReceiveHandlers(o: ImportReceiveOptions): Record<string, StagedHandler> {
  const store = createPgImportWriteStore(o.client);
  return {
    [IMPORT_RECEIVE_QUEUE]: staged(async (job) => {
      const { importId, kind, key } = job.payload;
      if (typeof importId !== "string" || typeof kind !== "string" || typeof key !== "string") throw new Error("import_receive needs importId, kind and key");
      await receiveImport({ store, uploads: o.uploads() }, job.workspaceId, importId, kind, key);
    }),
  };
}
