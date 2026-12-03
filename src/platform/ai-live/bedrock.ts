// Live AiTextPort and AiVisionPort over the Bedrock Converse API. SigV4 via fetch, no AWS SDK (same approach as
// storage/s3.ts). UNVERIFIED against real Bedrock (no network here); tests use an injected fetch.
// CR-02 W3-L4 (CR2-R38.1, CR-A02, CR-A03): the model ids come from config (AI_TEXT_MODEL_ID, AI_VISION_MODEL_ID) and default
// to Claude Haiku 4.5 through the India inference profile (./models.ts); each call's maxTokens is its purpose's
// maxOutputTokens from prompts/<purpose>/budget.json (./output-limits.ts), the amount the AI Gateway reserved; usage that
// Bedrock does not report in full comes back as 0 tokens with no split, which the Gateway counts as the reserved amount.
import { systemNow } from "../clock/index.ts";
import type { AiTextPort, AiTextRequest, AiTextResponse, AiVisionPort, AiVisionRequest } from "../ports/index.ts";
import { signJsonRequest, type CredentialSource, type S3Credentials } from "../storage/s3.ts";
import { DEFAULT_TEXT_MODEL_ID, DEFAULT_VISION_MODEL_ID, isModelId } from "./models.ts";
import { outputLimitFor } from "./output-limits.ts";

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<Response>;

export { DEFAULT_TEXT_MODEL_ID, DEFAULT_VISION_MODEL_ID } from "./models.ts";

/** maxTokens for a purpose with no output limit of its own. */
export const DEFAULT_MAX_TOKENS = 1024;

export interface BedrockOptions {
  region: string;
  credentials: CredentialSource;
  /** A Bedrock model id, inference profile id or ARN (./models.ts). Default: the India Claude Haiku 4.5 profile. */
  modelId?: string;
  /** maxTokens for a purpose that has no entry in `outputLimits`. Default 1024. */
  maxTokens?: number;
  /** Each purpose's maxOutputTokens (readOutputLimits over prompts/), sent as that call's maxTokens. */
  outputLimits?: Readonly<Record<string, number>>;
  /** Override for tests. Default `bedrock-runtime.<region>.amazonaws.com`. */
  host?: string;
  fetch?: FetchLike;
  now?: () => Date;
  timeoutMs?: number;
}

export class BedrockError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Bedrock converse failed with status ${status}`); // never includes the body, headers or keys
    this.name = "BedrockError";
    this.status = status;
  }
}

const enc = (s: string): string => encodeURIComponent(s);

/** Image format by magic bytes. Anything else is refused rather than guessed. */
function imageFormat(b: Uint8Array): "png" | "jpeg" | "gif" | "webp" {
  if (b.length > 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length > 3 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "gif";
  if (b.length > 12 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "webp";
  throw new Error("unsupported image format");
}

/** Pulls the JSON object out of a model reply, tolerating a code fence. Throws without echoing the reply. */
function parseJsonReply(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(t);
  } catch {
    throw new Error("Bedrock reply was not valid JSON");
  }
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/**
 * The tokens of one reply from Bedrock's `usage`. The total is `totalTokens`, else input plus output when both are whole
 * numbers; the split is passed on only when both are given and add up (CR-A01). Anything less is reported as 0 tokens with no
 * split: the usage is unknown, and the AI Gateway then keeps the reserved amount instead of refunding it (CR-A03).
 */
export function usageOf(u: { totalTokens?: unknown; inputTokens?: unknown; outputTokens?: unknown } | undefined): Pick<AiTextResponse, "tokens" | "inputTokens" | "outputTokens"> {
  const i = u?.inputTokens;
  const o = u?.outputTokens;
  const both = isCount(i) && isCount(o);
  const total = isCount(u?.totalTokens) ? u.totalTokens : both ? i + o : 0;
  if (total === 0) return { tokens: 0 };
  return both && i + o === total ? { tokens: total, inputTokens: i, outputTokens: o } : { tokens: total };
}

function converse(opts: BedrockOptions, defaultModel: string): (purpose: string, system: string, content: unknown[]) => Promise<AiTextResponse> {
  const host = opts.host ?? `bedrock-runtime.${opts.region}.amazonaws.com`;
  const doFetch: FetchLike = opts.fetch ?? ((u, i) => fetch(u, i));
  const now = opts.now ?? systemNow;
  const modelId = opts.modelId ?? defaultModel;
  // The id goes into the request path; one that is not a model id, profile id or ARN is refused when the adapter is built.
  if (!isModelId(modelId)) throw new Error("Bedrock model id is not a model id, inference profile id or ARN");
  const path = `/model/${enc(modelId)}/converse`;
  const creds = async (): Promise<S3Credentials> => (typeof opts.credentials === "function" ? opts.credentials() : opts.credentials);
  return async (purpose, system, content) => {
    const body = JSON.stringify({
      system: [{ text: system }],
      messages: [{ role: "user", content }],
      inferenceConfig: { maxTokens: outputLimitFor(opts.outputLimits, purpose, opts.maxTokens ?? DEFAULT_MAX_TOKENS), temperature: 0 },
    });
    const headers = signJsonRequest({ service: "bedrock", host, path, body, region: opts.region, credentials: await creds(), now: now() });
    const res = await doFetch(`https://${host}${path}`, { method: "POST", headers, body, signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000) });
    if (!res.ok) throw new BedrockError(res.status);
    const j = (await res.json()) as {
      output?: { message?: { content?: { text?: unknown }[] } };
      usage?: { totalTokens?: unknown; inputTokens?: unknown; outputTokens?: unknown };
    };
    const text = j.output?.message?.content?.find((c) => typeof c.text === "string")?.text;
    if (typeof text !== "string") throw new Error("Bedrock reply had no text");
    return { output: parseJsonReply(text), ...usageOf(j.usage) };
  };
}

export function createBedrockText(opts: BedrockOptions): AiTextPort {
  const call = converse(opts, DEFAULT_TEXT_MODEL_ID);
  return {
    kind: "live",
    model: opts.modelId ?? DEFAULT_TEXT_MODEL_ID,
    generate: (req: AiTextRequest) => call(req.purpose, req.system, [{ text: req.data }]),
  };
}

export function createBedrockVision(opts: BedrockOptions): AiVisionPort {
  const call = converse(opts, DEFAULT_VISION_MODEL_ID);
  return {
    kind: "live",
    model: opts.modelId ?? DEFAULT_VISION_MODEL_ID,
    read: async (req: AiVisionRequest) =>
      call(req.purpose, req.system, [{ image: { format: imageFormat(req.image), source: { bytes: Buffer.from(req.image).toString("base64") } } }]),
  };
}
