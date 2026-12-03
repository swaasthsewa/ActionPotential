// Postgres adapters for the capture_voice Worker job (CR-01 task 50.3; AC-R3.3c, AC-R28.6b; migration 0033). RLS scopes every
// query to the workspace. In the Worker every write joins the job's own transaction (runJob scopes the handler), so it commits
// only when the handler returns.
// CR-02 W1-E4 (CR2-R12.4): `save` writes the outcome and drops the recording in one UPDATE. A try runs under a savepoint
// (`guard`): when it throws, the savepoint is rolled back, so the transaction stays usable and the recording is still there.
// Before the final attempt the handler throws again and the whole job rolls back (the recording kept for the retry); on the
// final attempt the recording is deleted with an audit row and the handler returns, so that deletion commits.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import type { Handler } from "../../platform/jobs/index.ts";
import type { Gateway, GatewayRecord } from "../../platform/ai-gateway/index.ts";
import type { AiSpeechPort } from "../../platform/ports/index.ts";
import { DEFAULT_MAX_ATTEMPTS } from "../../platform/jobs/index.ts";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { processVoiceNote, voiceAttempt, type StoredVoiceNote, type VoiceDeps } from "./voice.ts";
import { voiceStatusOf, type AudioType } from "./voice-note.ts";
import { VOICE_QUEUE } from "./pg-store.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const audioTypeOf = (v: unknown): AudioType | null => (v === "webm" || v === "ogg" || v === "mp4" ? v : null);

export async function loadVoiceNote(client: TxClient, ws: string, id: string): Promise<StoredVoiceNote | null> {
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(await tx.query("SELECT id, voice_status, audio, audio_type, note FROM captures WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, id]))[0];
    if (!r) return null;
    return {
      id: String(r.id),
      voiceStatus: voiceStatusOf(r.voice_status),
      audio: r.audio instanceof Uint8Array ? r.audio : null,
      audioType: audioTypeOf(r.audio_type),
      note: r.note == null ? null : String(r.note),
    };
  });
}

/**
 * Drops a capture's recording. A voice note still waiting is marked failed, so a job that died before it could save never
 * leaves a capture waiting for a recording that is gone.
 */
export async function deleteVoiceAudio(client: TxClient, ws: string, id: string, gaveUp?: { attempts: number; ctx: WorkspaceContext }): Promise<void> {
  await withWorkspace(client, ws, async (tx) => {
    const r = await tx.query(
      "UPDATE captures SET audio = NULL, audio_type = NULL, voice_status = CASE WHEN voice_status = 'waiting' THEN 'failed' ELSE voice_status END " +
        "WHERE workspace_id = $1::uuid AND id = $2::uuid AND (audio IS NOT NULL OR voice_status = 'waiting') RETURNING id",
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

/** One try under a savepoint: a throw rolls back only that try, so the job's transaction can still drop the recording. */
export async function underSavepoint<T>(client: TxClient, ws: string, run: () => Promise<T>): Promise<T> {
  return withWorkspace(client, ws, async (tx) => {
    await tx.query("SAVEPOINT capture_voice_try");
    let result: T;
    try {
      result = await run();
    } catch (e) {
      await tx.query("ROLLBACK TO SAVEPOINT capture_voice_try");
      throw e;
    }
    await tx.query("RELEASE SAVEPOINT capture_voice_try");
    return result;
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
}

export function voiceDeps(o: VoiceJobOptions): VoiceDeps {
  return {
    load: (ws, id) => loadVoiceNote(o.client, ws, id),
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
    guard: (ws, run) => underSavepoint(o.client, ws, run),
    ...(o.record ? { record: o.record } : {}),
    ...(o.clockMs ? { clockMs: o.clockMs } : {}),
  };
}

/** The Worker's capture_voice handler. */
export function voiceHandlers(o: VoiceJobOptions): Record<string, Handler> {
  const deps = voiceDeps(o);
  return {
    [VOICE_QUEUE]: async (job) => {
      const id = job.payload.captureId;
      if (typeof id !== "string") throw new Error("voice job needs a captureId");
      const ctx = { workspaceId: job.workspaceId, clockOffsetDays: typeof job.payload.clockOffsetDays === "number" ? job.payload.clockOffsetDays : 0 };
      // The recording stays for a retry until the queue's last attempt (CR2-R12.4).
      await processVoiceNote(deps, job.workspaceId, id, ctx, voiceAttempt(job.attempts, o.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
    },
  };
}
