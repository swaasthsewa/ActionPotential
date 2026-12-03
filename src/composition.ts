// Composition root for the Worker (AC-R28.1a, AC-R28.2b, AC-R32.6). Passes the S3 adapter to selectPorts and registers the
// pipeline and scheduler job handlers by queue. No process.env reads here: the caller passes the config and the ECS
// credentials URI. UNVERIFIED against real S3 and Postgres; tests use simulators and fakes.
import type { Config } from "./platform/config/index.ts";
import type { JobHandler } from "./platform/jobs/index.ts";
import { selectPorts, type LiveAdapters, type Ports } from "./platform/ports/index.ts";
import { createBedrockText, createBedrockVision, type BedrockOptions } from "./platform/ai-live/bedrock.ts";
import { createTranscribeSpeech, transcribeConfigured } from "./platform/ai-live/transcribe.ts";
import { readOutputLimits } from "./platform/ai-live/output-limits.ts";
import { join } from "node:path";
import { createS3Storage, ec2InstanceRoleCredentials, ecsTaskRoleCredentials, type S3Credentials, type S3Options } from "./platform/storage/s3.ts";
import { createPipeline, type PipelineDeps } from "./modules/extract/pipeline/index.ts";
import {
  DEMO_CLEANUP_QUEUE, REVIVAL_QUEUE, demoCleanupHandler, revivalDailyHandler,
  createPgBriefJobStore, morningBriefHandlers,
  type DemoCleanupDeps, type RevivalJobDeps,
} from "./modules/scheduler-jobs/index.ts";
import { createLogger } from "./platform/log/index.ts";
import type { Schedule } from "./scheduler.ts";
import { CARD_PHOTO_PURGE_QUEUE, cardPhotoPurgeHandler } from "./modules/capture/photo-purge.ts";
import { LEDGER_CHECKPOINT_QUEUE, ledgerCheckpointHandler } from "./modules/consent/checkpoint/index.ts";
import { createPgCheckpointStore } from "./modules/consent/checkpoint/pg-store.ts";
import { loadWorkspaceContext } from "./modules/scheduler-jobs/pg-store.ts";
import { createKeyService } from "./platform/keys/index.ts";
import { RETENTION_QUEUE, retentionHandler } from "./platform/jobs/retention.ts";
import { SCHEDULES } from "./main-scheduler.ts";

export interface CompositionOptions {
  config: Config;
  /** AWS_CONTAINER_CREDENTIALS_RELATIVE_URI of the ECS task. Without it (and without `s3Credentials`) no S3 adapter is built. */
  ecsCredentialsUri?: string;
  /** Read credentials from the EC2 instance role (IMDSv2). Used when `ecsCredentialsUri` is absent. */
  ec2Credentials?: boolean;
  /** Static credentials or a provider, for tests and S3-compatible endpoints. Wins over the two sources above. */
  s3Credentials?: S3Options["credentials"];
  s3?: Pick<S3Options, "host" | "fetch" | "now">;
  /**
   * Bedrock test overrides (fetch, host, now, output limits) and model ids. Region and credentials come from the config and the
   * S3 credential source; the model ids default to AI_TEXT_MODEL_ID and AI_VISION_MODEL_ID, and the output limits to each
   * prompts/<purpose>/budget.json's maxOutputTokens (CR2-R38.1).
   */
  bedrock?: Pick<BedrockOptions, "host" | "fetch" | "now" | "maxTokens" | "outputLimits"> & { textModelId?: string; visionModelId?: string; promptsRoot?: string };
  /** Other live adapters, passed through to selectPorts. Win over the Bedrock ones. */
  live?: Omit<LiveAdapters, "storage">;
  pipeline: PipelineDeps;
  revival: RevivalJobDeps;
  demoCleanup: DemoCleanupDeps;
  /** Further queues, for example capture_process (task 21.3). A queue name already taken throws. */
  extraHandlers?: Record<string, JobHandler>;
}

export interface Composition {
  ports: Ports;
  /** Handlers keyed by queue name, ready for RunDeps.handlers: classic or staged (CR-02 W3-L1). */
  handlers: Record<string, JobHandler>;
  /** Schedules the Scheduler process ticks (src/main-scheduler.ts); listed here so a test proves each has a handler. */
  schedules: readonly Schedule[];
}

/** The parts of CompositionOptions that pick AI credentials; the Web process passes only these (src/web-data.ts). */
export type AiSourceOptions = Pick<CompositionOptions, "config" | "s3Credentials" | "ecsCredentialsUri" | "ec2Credentials" | "bedrock">;

function credentialSource(o: AiSourceOptions): S3Options["credentials"] | undefined {
  if (o.s3Credentials) return o.s3Credentials;
  if (o.ecsCredentialsUri) return ecsTaskRoleCredentials(o.ecsCredentialsUri);
  return o.ec2Credentials ? ec2InstanceRoleCredentials() : undefined;
}

/**
 * Builds the S3 adapter, or returns undefined when bucket, region or credentials are missing. `compose` keeps the simulator
 * outside production and throws in production. The Web process calls it too, for presigned uploads (src/web-data.ts).
 */
export function s3Factory(o: AiSourceOptions & Pick<CompositionOptions, "s3">): (() => ReturnType<typeof createS3Storage>) | undefined {
  const bucket = o.config.get("S3_BUCKET");
  const region = o.config.get("AWS_REGION");
  const credentials: S3Options["credentials"] | undefined =
    credentialSource(o);
  if (!bucket || !region || !credentials) return undefined;
  return () => createS3Storage({ bucket, region, credentials: credentials as S3Credentials | (() => Promise<S3Credentials>), ...o.s3 });
}

/**
 * AWS factories for AI_MODE=live, or none when the region or credentials are missing (selectPorts then keeps the simulators).
 * Speech is the Amazon Transcribe adapter (src/platform/ai-live/transcribe.ts): batch jobs through the upload bucket when the
 * owner switched it on (TRANSCRIBE_ENABLED, CR2-R37.2, D8) and the bucket's S3 adapter can be built; otherwise it refuses every
 * call, so live AI never answers a voice note with the Simulator.
 */
export function bedrockFactories(o: AiSourceOptions & Partial<Pick<CompositionOptions, "s3">>): Pick<LiveAdapters, "text" | "vision" | "speech"> {
  const region = o.config.get("AWS_REGION");
  const credentials: S3Options["credentials"] | undefined =
    credentialSource(o);
  if (o.config.get("AI_MODE") !== "live" || !region || !credentials) return {};
  const { textModelId, visionModelId, promptsRoot, outputLimits, ...rest } = o.bedrock ?? {};
  // Each call's maxTokens is its purpose's maxOutputTokens, the amount the Gateway reserved (CR2-R38.1, CR-A02).
  const limits = outputLimits ?? readOutputLimits(promptsRoot ?? join(process.cwd(), "prompts"));
  const bucket = o.config.get("S3_BUCKET");
  const storage = s3Factory(o);
  const transcribe = bucket && storage && transcribeConfigured(o.config, o.config.get("TRANSCRIBE_ENABLED")) ? { bucket, storage } : null;
  return {
    text: () => createBedrockText({ region, credentials, ...rest, outputLimits: limits, modelId: textModelId ?? o.config.get("AI_TEXT_MODEL_ID") }),
    vision: () => createBedrockVision({ region, credentials, ...rest, outputLimits: limits, modelId: visionModelId ?? o.config.get("AI_VISION_MODEL_ID") }),
    speech: () => (transcribe ? createTranscribeSpeech({ region, bucket: transcribe.bucket, credentials, storage: transcribe.storage() }) : createTranscribeSpeech()),
  };
}

export function compose(o: CompositionOptions): Composition {
  const storage = s3Factory(o);
  // Fail closed: a production deploy missing bucket, region or credentials must not keep uploads in process memory.
  if (!storage && o.config.get("NODE_ENV") === "production") {
    throw new Error("production needs S3_BUCKET, AWS_REGION and S3 credentials (ecsCredentialsUri, ec2Credentials or s3Credentials); refusing to start with simulated storage");
  }
  const ports = selectPorts(o.config, { ...bedrockFactories(o), ...o.live, ...(storage ? { storage } : {}) });
  const handlers: Record<string, JobHandler> = {};
  const register = (queue: string, h: JobHandler): void => {
    if (handlers[queue]) throw new Error(`two handlers registered for queue ${queue}`);
    handlers[queue] = h;
  };
  for (const [queue, h] of Object.entries(createPipeline(o.pipeline).handlers())) register(queue, h);
  register(REVIVAL_QUEUE, revivalDailyHandler(o.revival));
  register(DEMO_CLEANUP_QUEUE, demoCleanupHandler(o.demoCleanup));
  register(CARD_PHOTO_PURGE_QUEUE, cardPhotoPurgeHandler());
  const keys = createKeyService(o.config.get("CONSENT_MASTER_KEY"));
  // Hourly signed checkpoint of the ledger head (AC-R12.8), signed with the workspace key derived from CONSENT_MASTER_KEY.
  register(
    LEDGER_CHECKPOINT_QUEUE,
    ledgerCheckpointHandler({
      keys,
      storeFor: (tx) => createPgCheckpointStore(tx),
      context: async (tx, workspaceId) => {
        const { clockOffsetDays } = await loadWorkspaceContext(tx, workspaceId);
        return { workspaceId, clockOffsetDays };
      },
    }),
  );
  // CR-02 W2-D4: the opt-in morning brief (a check every 15 minutes, at most one send a day). Logs host and outcome only.
  const briefLog = createLogger((line) => console.log(line));
  const brief = morningBriefHandlers({
    masterKey: o.config.get("CONSENT_MASTER_KEY"),
    storeFor: (tx) => createPgBriefJobStore(tx),
    log: (level, msg, fields) => briefLog.log(level, msg, fields),
  });
  for (const [queue, h] of Object.entries(brief)) register(queue, h);
  // CR-02 W3-L8: the daily retention job (staged: one short transaction per erasure), signing its checkpoint like the one above.
  register(RETENTION_QUEUE, retentionHandler({ keys }));
  for (const [queue, h] of Object.entries(o.extraHandlers ?? {})) register(queue, h);
  return { ports, handlers, schedules: SCHEDULES };
}
