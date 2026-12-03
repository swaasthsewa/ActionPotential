// Postgres adapters for the capture_voice Worker job (CR-01 task 50.3; AC-R3.3c, AC-R28.6b; migration 0033). RLS scopes every
// query to the workspace.
// CR-02 W1-E4 (CR2-R12.4): `save` writes the outcome and drops the recording in one UPDATE.
// CR-02 W3-L1 (CR2-R36.1, CR2-P9): the job is staged. The load, the save and the deletion are each a short transaction of their
// own, and the speech and AI calls run between them as one job step, with no transaction open. A try that throws has written
// nothing, so the recording is still there: before the final attempt the handler throws again (the recording kept for the
// retry, which reuses a finished step); on the final attempt the recording is deleted with an audit row and the handler returns.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { staged, type JobHandler } from "../../platform/jobs/index.ts";
import type { Gateway, GatewayRecord } from "../../platform/ai-gateway/index.ts";
import type { AiSpeechPort } from "../../platform/ports/index.ts";
import { DEFAULT_MAX_ATTEMPTS } from "../../platform/jobs/index.ts";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { processVoiceNote, voiceAttempt, type StoredVoiceNote, type VoiceDeps } from "./voice.ts";
import { VOICE_NOTE_UPLOAD, voiceStatusOf, type AudioType } from "./voice-note.ts";
import type { DirectUploads } from "../../platform/storage/direct-upload.ts";
import { VOICE_QUEUE } from "./pg-store.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const audioTypeOf = (v: unknown): AudioType | null => (v === "webm" || v === "ogg" || v === "mp4" ? v : null);

/**
 * A recording in S3 (CR2-R37.1, migration 0048 audio_key) is read through `uploads` with the voice note limit; one that is gone
 * reads as no recording. W3-E10 (Amazon Transcribe) reads the same object by its s3:// URI instead (DirectUploads.uri).
 */
export async function loadVoiceNote(client: TxClient, ws: string, id: string, uploads: DirectUploads | null = null): Promise<StoredVoiceNote | null> {
  const r = await withWorkspace(client, ws, async (tx) =>
    rowsOf(await tx.query("SELECT id, voice_status, audio, audio_key, audio_type, note FROM captures WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, id]))[0],
  );
  if (!r) return null;
  let audio: Uint8Array | null = r.audio instanceof Uint8Array ? r.audio : null;
  if (!audio && typeof r.audio_key === "string") {
    if (!uploads) throw new Error("this voice note is in S3, but the Worker has no S3 storage");
    const got = await uploads.read(ws, VOICE_NOTE_UPLOAD, r.audio_key);
    audio = got.ok ? got.bytes : null;
  }
  return {
    id: String(r.id),
    voiceStatus: voiceStatusOf(r.voice_status),
    audio,
    audioType: audioTypeOf(r.audio_type),
    note: r.note == null ? null : String(r.note),
  };
}

/**
 * Drops a capture's recording. A voice note still waiting is marked failed, so a job that died before it could save never
 * leaves a capture waiting for a recording that is gone.
 */
export async function deleteVoiceAudio(client: TxClient, ws: string, id: string, gaveUp?: { attempts: number; ctx: WorkspaceContext }): Promise<void> {
  await withWorkspace(client, ws, async (tx) => {
    const r = await tx.query(
      "UPDATE captures SET audio = NULL, audio_type = NULL, voice_status = CASE WHEN voice_status = 'waiting' THEN 'failed' ELSE voice_status END " +
        "WHERE workspace_id = $1::uuid AND id = $2::uuid AND (audio IS NOT NULL OR audio_key IS NOT NULL OR voice_status = 'waiting') RETURNING id",
      [ws, id],
    );
    // The final attempt gave up: say so in the audit log (counts only, as for a saved voice note).
    if (gaveUp && rowsOf(r).length > 0) {
      await recordAudit(tx, gaveUp.ctx, {
        actor: "system:capture_voice",
        action: "capture.voice_note",
        entity: "capture",
        entityId: id,
        before: { voice_status: "waiting" },
        after: { voice_status: "failed", attempts: gaveUp.attempts, recording_deleted: true },
      });
    }
  });
}

export interface VoiceJobOptions {
  client: TxClient;
  gateway: Pick<Gateway, "run" | "runTagged">;
  /** Late-bound: the speech port compose selects. */
  speech: () => AiSpeechPort | undefined;
  allowSimulator: boolean;
  record?: (r: GatewayRecord) => Promise<void>;
  clockMs?: () => number;
  /** The Worker's attempt ceiling (RunDeps.maxAttempts); the default is the queue's. */
  maxAttempts?: number;
  /** Late-bound: direct uploads on the storage port compose selected, or null without S3 (CR2-R37.1). */
  uploads?: () => DirectUploads | null;
}

export function voiceDeps(o: VoiceJobOptions): VoiceDeps {
  return {
    load: (ws, id) => loadVoiceNote(o.client, ws, id, o.uploads?.() ?? null),
    speech: o.speech,
    allowSimulator: o.allowSimulator,
    gateway: o.gateway,
    // The note, its label and the status, and the recording dropped, with one audit row that holds counts and kinds only.
    save: (ws, id, out, ctx) =>
      withWorkspace(o.client, ws, async (tx) => {
        const done = out.status === "done";
        const updated = await tx.query(
          "UPDATE captures SET note = $3, note_simulated = CASE WHEN $4::boolean THEN $5::boolean ELSE note_simulated END, voice_status = $6, audio = NULL, audio_type = NULL " +
            "WHERE workspace_id = $1::uuid AND id = $2::uuid AND voice_status = 'waiting' RETURNING id",
          [ws, id, out.note, done, out.simulated, out.status],
        );
        if (rowsOf(updated).length === 0) return;
        await recordAudit(tx, ctx, {
          actor: "system:capture_voice",
          action: "capture.voice_note",
          entity: "capture",
          entityId: id,
          before: { voice_status: "waiting" },
          after: { voice_status: out.status, simulated: out.simulated, characters: out.characters, ...(out.language ? { language: out.language } : {}), recording_deleted: true },
        });
      }),
    deleteAudio: (ws, id, gaveUp) => deleteVoiceAudio(o.client, ws, id, gaveUp),
    ...(o.record ? { record: o.record } : {}),
    ...(o.clockMs ? { clockMs: o.clockMs } : {}),
  };
}

/** The Worker's capture_voice handler (staged: no transaction is open while speech and the AI run). */
export function voiceHandlers(o: VoiceJobOptions): Record<string, JobHandler> {
  const deps = voiceDeps(o);
  return {
    [VOICE_QUEUE]: staged(async (job, scope) => {
      const id = job.payload.captureId;
      if (typeof id !== "string") throw new Error("voice job needs a captureId");
      const ctx = { workspaceId: job.workspaceId, clockOffsetDays: typeof job.payload.clockOffsetDays === "number" ? job.payload.clockOffsetDays : 0 };
      // The recording stays for a retry until the queue's last attempt (CR2-R12.4).
      await processVoiceNote({ ...deps, step: (name, fn) => scope.step(name, fn) }, job.workspaceId, id, ctx, voiceAttempt(job.attempts, o.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
    }),
  };
}
