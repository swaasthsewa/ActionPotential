// Provider ports (AC-R28.1a, AC-R28.2a, AC-R28.2b). In Sandbox_Mode every AI port is its Simulator;
// live adapters are used only where AI_MODE is live and the workspace is not sandbox.
import type { Config } from "../config/index.ts";
import { SimulatorStorage, SimulatorText, SimulatorVision } from "../simulators/index.ts";

export interface AiTextRequest {
  purpose: string;
  /** Trusted instructions. */
  system: string;
  /** Delimited data block holding any outside text. */
  data: string;
}
export interface AiTextResponse {
  output: unknown;
  tokens: number;
}
export interface AiTextPort {
  readonly kind: "simulator" | "live";
  generate(req: AiTextRequest): Promise<AiTextResponse>;
}

export interface AiVisionRequest {
  purpose: string;
  system: string;
  image: Uint8Array;
}
export interface AiVisionPort {
  readonly kind: "simulator" | "live";
  read(req: AiVisionRequest): Promise<AiTextResponse>;
}

/** Thrown by a StoragePort.get with maxBytes when the object is larger. Any adapter that honours maxBytes throws this class. */
export class S3ObjectTooLarge extends Error {
  readonly maxBytes: number;
  constructor(maxBytes: number) {
    super(`S3 object is larger than ${maxBytes} bytes`);
    this.name = "S3ObjectTooLarge";
    this.maxBytes = maxBytes;
  }
}

export interface StoragePort {
  readonly kind: "simulator" | "s3";
  presignPut(key: string, contentType: string, expiresSeconds: number): Promise<string>;
  /** With maxBytes, the S3 adapter throws S3ObjectTooLarge instead of reading an oversize object. The simulator ignores it. */
  get(key: string, opts?: { maxBytes?: number }): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

export interface Ports {
  text: AiTextPort;
  vision: AiVisionPort;
  storage: StoragePort;
}

/** Live adapter factories. None are written yet; the keys exist so selection logic is testable. */
export interface LiveAdapters {
  text?: () => AiTextPort;
  vision?: () => AiVisionPort;
  storage?: () => StoragePort;
}

export function selectPorts(config: Config, live: LiveAdapters = {}): Ports {
  const aiLive = !config.get("SANDBOX_MODE") && config.get("AI_MODE") === "live";
  const storageLive = config.get("NODE_ENV") === "production" && !!config.get("S3_BUCKET");
  return {
    text: aiLive && live.text && config.get("AI_TEXT_API_KEY") ? live.text() : new SimulatorText(),
    vision: aiLive && live.vision && config.get("AI_VISION_API_KEY") ? live.vision() : new SimulatorVision(),
    storage: storageLive && live.storage ? live.storage() : new SimulatorStorage(),
  };
}
