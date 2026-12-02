// Simulators (AC-R28.2a): deterministic stand-ins for the AI and storage ports. No network.
import type { AiTextPort, AiTextRequest, AiTextResponse, AiVisionPort, AiVisionRequest, StoragePort } from "../ports/index.ts";
import { RULE_PURPOSES, simulateCard, simulateExtract, simulateFollowUp, simulateRevival, simulateStallReason } from "./extract-rules.ts";
import { simulatedCardRegions } from "./cards.ts";
import { simulateVoiceNote } from "./speech.ts";

export type Fixtures = Record<string, unknown>;

/**
 * Returns the fixture registered for a purpose. Without one, chat_extract and email_extract get rule-based simulated facts,
 * card_extract gets rule-based simulated fields, follow_up_draft and revival_draft get rule-based simulated drafts, stall_reason a
 * rule-based reason (all in extract-rules.ts), voice_transcribe the transcript as a tidy note (speech.ts), and every other
 * purpose an empty result. Token count is derived from input length.
 */
export class SimulatorText implements AiTextPort {
  readonly kind = "simulator" as const;
  /** Provenance for facts.ai_model (CR1-R35.3): no model was called. */
  readonly model = "simulator";
  private readonly fixtures: Fixtures;
  constructor(fixtures: Fixtures = {}) {
    this.fixtures = fixtures;
  }
  async generate(req: AiTextRequest): Promise<AiTextResponse> {
    const output =
      req.purpose in this.fixtures ? this.fixtures[req.purpose]
      : RULE_PURPOSES.has(req.purpose) ? simulateExtract(req.data)
      : req.purpose === "card_extract" ? simulateCard(req.data)
      : req.purpose === "follow_up_draft" ? simulateFollowUp(req.data)
      : req.purpose === "revival_draft" ? simulateRevival(req.data)
      : req.purpose === "stall_reason" ? simulateStallReason(req.data)
      : req.purpose === "voice_transcribe" ? simulateVoiceNote(req.data)
      : { facts: [] };
    // The count is derived from the input alone, so it is all input tokens (CR-A01): a Simulator writes no paid output.
    const tokens = Math.ceil((req.system.length + req.data.length) / 4);
    return { output, tokens, inputTokens: tokens, outputTokens: 0 };
  }
}

export class SimulatorVision implements AiVisionPort {
  readonly kind = "simulator" as const;
  /** For the AI usage per model (CR-A01): no model was called. */
  readonly model = "simulator";
  private readonly fixtures: Fixtures;
  constructor(fixtures: Fixtures = {}) {
    this.fixtures = fixtures;
  }
  /** card_read without a fixture: one of the synthetic cards in cards.ts, picked by the photo's hash. */
  async read(req: AiVisionRequest): Promise<AiTextResponse> {
    const output = req.purpose in this.fixtures ? this.fixtures[req.purpose] : req.purpose === "card_read" ? { regions: simulatedCardRegions(req.image) } : { facts: [] };
    const tokens = Math.ceil(req.image.length / 100) + 1;
    return { output, tokens, inputTokens: tokens, outputTokens: 0 };
  }
}

export class SimulatorStorage implements StoragePort {
  readonly kind = "simulator" as const;
  private readonly objects = new Map<string, Uint8Array>();
  async presignPut(key: string, _contentType: string, expiresSeconds: number): Promise<string> {
    return `simulator://storage/${encodeURIComponent(key)}?expires=${expiresSeconds}`;
  }
  async get(key: string): Promise<Uint8Array | null> {
    return this.objects.get(key) ?? null;
  }
  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
  /** Test and local helper standing in for the browser PUT to the presigned URL. */
  put(key: string, bytes: Uint8Array): void {
    this.objects.set(key, bytes);
  }
}
