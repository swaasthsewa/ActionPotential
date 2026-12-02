// Live AiTextPort and AiVisionPort over the Bedrock Converse API. SigV4 via fetch, no AWS SDK (same approach as
// storage/s3.ts). UNVERIFIED against real Bedrock (no network here); tests use an injected fetch.
import { systemNow } from "../clock/index.ts";
import type { AiTextPort, AiTextRequest, AiTextResponse, AiVisionPort, AiVisionRequest } from "../ports/index.ts";
import { signJsonRequest, type CredentialSource, type S3Credentials } from "../storage/s3.ts";

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<Response>;

export const DEFAULT_TEXT_MODEL_ID = "anthropic.claude-3-haiku-20240307-v1:0";
export const DEFAULT_VISION_MODEL_ID = "anthropic.claude-3-haiku-20240307-v1:0";

export interface BedrockOptions {
  region: string;
  credentials: CredentialSource;
  modelId?: string;
  maxTokens?: number;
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

function converse(opts: BedrockOptions, defaultModel: string): (system: string, content: unknown[]) => Promise<AiTextResponse> {
  const host = opts.host ?? `bedrock-runtime.${opts.region}.amazonaws.com`;
  const doFetch: FetchLike = opts.fetch ?? ((u, i) => fetch(u, i));
  const now = opts.now ?? systemNow;
  const path = `/model/${enc(opts.modelId ?? defaultModel)}/converse`;
  const creds = async (): Promise<S3Credentials> => (typeof opts.credentials === "function" ? opts.credentials() : opts.credentials);
  return async (system, content) => {
    const body = JSON.stringify({
      system: [{ text: system }],
      messages: [{ role: "user", content }],
      inferenceConfig: { maxTokens: opts.maxTokens ?? 1024, temperature: 0 },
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
    const u = j.usage ?? {};
    const tokens = typeof u.totalTokens === "number" ? u.totalTokens : Number(u.inputTokens ?? 0) + Number(u.outputTokens ?? 0);
    // The split is passed on only when Bedrock reported both counts (CR-A01); otherwise the Gateway estimates it.
    const split = typeof u.inputTokens === "number" && typeof u.outputTokens === "number" && u.inputTokens >= 0 && u.outputTokens >= 0 ? { inputTokens: u.inputTokens, outputTokens: u.outputTokens } : {};
    return { output: parseJsonReply(text), tokens: Number.isFinite(tokens) ? tokens : 0, ...split };
  };
}

export function createBedrockText(opts: BedrockOptions): AiTextPort {
  const call = converse(opts, DEFAULT_TEXT_MODEL_ID);
  return {
    kind: "live",
    model: opts.modelId ?? DEFAULT_TEXT_MODEL_ID,
    generate: (req: AiTextRequest) => call(req.system, [{ text: req.data }]),
  };
}

export function createBedrockVision(opts: BedrockOptions): AiVisionPort {
  const call = converse(opts, DEFAULT_VISION_MODEL_ID);
  return {
    kind: "live",
    model: opts.modelId ?? DEFAULT_VISION_MODEL_ID,
    read: async (req: AiVisionRequest) =>
      call(req.system, [{ image: { format: imageFormat(req.image), source: { bytes: Buffer.from(req.image).toString("base64") } } }]),
  };
}
