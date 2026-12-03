// Object keys and the bucket origin for browser uploads (CR-02 W3-L3, CR2-R37.1). Pure: no node: imports, so middleware.ts
// (edge runtime) may import uploadOrigin for the page's connect-src.
//
// Every browser upload lands under `raw/<workspace id>/<purpose>/<upload id>`. The bucket's lifecycle rule deletes everything
// under raw/ 7 days after it was written (infra/lib/action-potential-stack.ts), the host role may write only under raw/, and the
// app deletes an object as soon as it has been processed. The workspace id in the key lets every reader check that the key
// belongs to the signed-in workspace before it touches the object.

export const RAW_PREFIX = "raw/";

/** What an upload is for. Each purpose has its own size and type rule, set by the module that reads it. */
export const UPLOAD_PURPOSES = ["import_whatsapp", "import_mbox", "card_photo", "voice_note"] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isPurpose = (v: string): v is UploadPurpose => (UPLOAD_PURPOSES as readonly string[]).includes(v);

export interface RawKey {
  workspaceId: string;
  purpose: UploadPurpose;
  uploadId: string;
}

/** `raw/<workspace>/<purpose>/<upload id>`. Both ids must be lower-case UUIDs; anything else throws. */
export function rawKey(workspaceId: string, purpose: UploadPurpose, uploadId: string): string {
  if (!UUID.test(workspaceId)) throw new Error("workspace id must be a lower-case UUID");
  if (!UUID.test(uploadId)) throw new Error("upload id must be a lower-case UUID");
  if (!isPurpose(purpose)) throw new Error("unknown upload purpose");
  return `${RAW_PREFIX}${workspaceId}/${purpose}/${uploadId}`;
}

/** The parts of a raw upload key, or null for any other text (a key is never trusted before this check). */
export function parseRawKey(key: unknown): RawKey | null {
  if (typeof key !== "string" || key.length > 200 || !key.startsWith(RAW_PREFIX)) return null;
  const parts = key.slice(RAW_PREFIX.length).split("/");
  if (parts.length !== 3) return null;
  const [workspaceId, purpose, uploadId] = parts as [string, string, string];
  if (!UUID.test(workspaceId) || !UUID.test(uploadId) || !isPurpose(purpose)) return null;
  return { workspaceId, purpose, uploadId };
}

/** True when `key` is a raw upload key of this workspace (and of this purpose, when given). */
export function isRawKeyOf(key: unknown, workspaceId: string, purpose?: UploadPurpose): key is string {
  const k = parseRawKey(key);
  return k !== null && k.workspaceId === workspaceId && (purpose === undefined || k.purpose === purpose);
}

// S3 bucket names: 3 to 63 lower-case letters, digits and hyphens. Dots are refused: a dotted name breaks the TLS certificate
// of the virtual-hosted endpoint browsers PUT to.
const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/;

/**
 * The https origin browsers PUT to for `bucket` in `region` (the virtual-hosted regional endpoint, as createS3Storage uses), or
 * null when either value is missing or not a plain bucket name and region. Used for the upload pages' connect-src and for the
 * bucket's CORS rule.
 */
export function uploadOrigin(bucket: string | undefined, region: string | undefined): string | null {
  if (!bucket || !region || !BUCKET.test(bucket) || !REGION.test(region)) return null;
  return `https://${bucket}.s3.${region}.amazonaws.com`;
}
