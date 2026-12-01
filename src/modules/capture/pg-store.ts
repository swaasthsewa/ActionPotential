// Postgres adapters for Expo_Mode captures (tasks 21.3 to 21.5). RLS scopes every query to the workspace.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { enqueue } from "../../platform/jobs/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import type { Handler } from "../../platform/jobs/index.ts";
import type { Gateway } from "../../platform/ai-gateway/index.ts";
import { createKeyService } from "../../platform/keys/index.ts";
import { createLedger } from "../consent/ledger/index.ts";
import { createPgConsentStore } from "../consent/ledger/pg-store.ts";
import { createReceiptSigner } from "../consent/receipt/index.ts";
import { createBasisRecorder } from "../consent/gate/basis.ts";
import { createPgPersonWriter } from "../../views/public-store.ts";
import { CAPTURE_QUEUE, processCapture, simulatedCardRegions, type Agreement, type CaptureStore, type ProcessDeps, type StoredCapture } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

async function offsetOf(tx: TxClient, ws: string): Promise<number> {
  return Number(rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0]?.clock_offset_days ?? 0);
}

/** `client` must support `scoped` (createPgTx(pool).client) so the insert and the enqueue are one transaction. */
export function createPgCaptureStore(client: TxClient): CaptureStore {
  return {
    upsert: (ws, memberId, c) =>
      withWorkspace(client, ws, async (tx) => {
        const ev = rowsOf(await tx.query("SELECT id FROM events WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, c.eventId]))[0];
        if (!ev) return { unknownEvent: true as const };
        const inserted = rowsOf(
          await tx.query(
            `INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, note, image, image_type)
             VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::timestamptz, $6, $7, $8, $9, $10)
             ON CONFLICT (workspace_id, client_capture_id) DO NOTHING RETURNING id`,
            [ws, c.eventId, c.clientCaptureId, memberId, c.capturedAt, c.tag, c.agreement, c.note, Buffer.from(c.image), c.imageType],
          ),
        )[0];
        if (!inserted) {
          const row = rowsOf(await tx.query("SELECT id FROM captures WHERE workspace_id = $1::uuid AND client_capture_id = $2", [ws, c.clientCaptureId]))[0];
          return { id: String(row?.id), created: false };
        }
        const id = String(inserted.id);
        const clockOffsetDays = await offsetOf(tx, ws);
        await enqueue(tx, { workspaceId: ws, queue: CAPTURE_QUEUE, payload: { captureId: id, clockOffsetDays } }, `${CAPTURE_QUEUE}:${id}`);
        await recordAudit(tx, { workspaceId: ws, clockOffsetDays }, { actor: memberId, action: "capture.sync", entity: "capture", entityId: id, before: null, after: { tag: c.tag, agreement: c.agreement, event: c.eventId } });
        return { id, created: true };
      }),
  };
}

export interface CaptureRow {
  id: string;
  eventId: string;
  tag: string;
  agreement: Agreement;
  note: string | null;
  status: string;
  fields: Record<string, unknown>;
  simulated: boolean;
  capturedAt: string;
  personId: string | null;
}

/** Captures of one Event, newest first, for the capture review list and the Event summary. The photo is never read here. */
export async function listCaptures(client: TxClient, ws: string, eventId: string, limit = 500): Promise<CaptureRow[]> {
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT id, event_id, tag, agreement, note, status, fields, simulated, captured_at, person_id FROM captures WHERE workspace_id = $1::uuid AND event_id = $2::uuid ORDER BY captured_at DESC, id DESC LIMIT $3",
        [ws, eventId, limit],
      ),
    ).map((r) => ({
      id: String(r.id),
      eventId: String(r.event_id),
      tag: String(r.tag),
      agreement: String(r.agreement) as Agreement,
      note: r.note == null ? null : String(r.note),
      status: String(r.status),
      fields: r.fields && typeof r.fields === "object" ? (r.fields as Record<string, unknown>) : {},
      simulated: r.simulated === true,
      capturedAt: iso(r.captured_at),
      personId: r.person_id == null ? null : String(r.person_id),
    })),
  );
}

export interface CaptureJobOptions {
  client: TxClient;
  gateway: Pick<Gateway, "run">;
  masterKey: string;
  /** True when the Simulators run (Sandbox_Mode): a Simulated card reader stands in for the Vision port. */
  simulated: boolean;
}

/** The Worker's capture_process handler (task 21.3). */
export function captureHandlers(o: CaptureJobOptions): Record<string, Handler> {
  const keys = createKeyService(o.masterKey);
  const consent = createPgConsentStore(o.client);
  const ledger = createLedger({ store: consent });
  const people = createPgPersonWriter(o.client);
  const deps: ProcessDeps = {
    gateway: o.gateway,
    simulated: o.simulated,
    // No live Vision reader that returns region text is wired yet (task 21.1), so outside Sandbox_Mode the capture says so.
    readRegions: async (image) => (o.simulated ? simulatedCardRegions(image) : null),
    load: (ws, id) =>
      withWorkspace(o.client, ws, async (tx): Promise<StoredCapture | null> => {
        const r = rowsOf(
          await tx.query(
            "SELECT c.id, c.agreement, c.captured_by, c.captured_at, c.image, c.status, coalesce(e.notice_version, 'v1') AS notice_version FROM captures c JOIN events e ON e.id = c.event_id WHERE c.workspace_id = $1::uuid AND c.id = $2::uuid",
            [ws, id],
          ),
        )[0];
        if (!r) return null;
        return {
          id: String(r.id),
          workspaceId: ws,
          agreement: String(r.agreement) as Agreement,
          capturedBy: r.captured_by == null ? null : String(r.captured_by),
          capturedAt: iso(r.captured_at),
          image: r.image instanceof Uint8Array ? r.image : null,
          status: String(r.status),
          noticeVersion: String(r.notice_version),
        };
      }),
    ensurePerson: (ws, p) => people.ensure(ws, p),
    recordBasis: async (ws, b, ctx) => {
      const keyId = String(rowsOf(await withWorkspace(o.client, ws, (tx) => tx.query("SELECT signing_key_id FROM workspaces WHERE id = $1::uuid", [ws])))[0]?.signing_key_id);
      const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys, signingKeyId: keyId }), ledger, store: consent });
      const input = { personId: b.personId, channel: b.channel, capturedBy: b.capturedBy, noticeVersion: b.noticeVersion, personal: b.personal };
      if (b.agreement === "card_given") await recorder.recordCardGiven(input, ctx);
      else await recorder.recordStaffVerbal(input, ctx);
    },
    finish: (ws, id, r) =>
      withWorkspace(o.client, ws, async (tx) => {
        await tx.query("UPDATE captures SET status = $3, fields = $4::jsonb, person_id = $5::uuid, simulated = $6, image = NULL WHERE workspace_id = $1::uuid AND id = $2::uuid", [
          ws,
          id,
          r.status,
          JSON.stringify(r.fields),
          r.personId,
          r.simulated,
        ]);
      }),
  };
  return {
    [CAPTURE_QUEUE]: async (job) => {
      const id = job.payload.captureId;
      if (typeof id !== "string") throw new Error("capture job needs a captureId");
      const ctx = { workspaceId: job.workspaceId, clockOffsetDays: typeof job.payload.clockOffsetDays === "number" ? job.payload.clockOffsetDays : 0 };
      await processCapture(deps, job.workspaceId, id, ctx);
    },
  };
}
