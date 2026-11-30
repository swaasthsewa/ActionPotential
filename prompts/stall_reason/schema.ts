// stall_reason output (AC-R10.2, AC-R28.7). The reason comes from a fixed list. Below medium confidence the schema
// records `unclear`, so the stored reason is always `unclear` when the model was unsure.
import type { Fact } from "../../src/platform/ai-gateway/index.ts";
import { CONFIDENCE, defineSchema, oneOf, str, strictObject, type Confidence } from "../../src/platform/ai-gateway/schema-kit.ts";

export const REASONS = [
  "went_quiet_after_price",
  "waiting_for_budget",
  "decision_maker_changed",
  "timing",
  "chose_another_option",
  "our_follow_up_stopped",
  "question_unanswered",
  "unclear",
] as const;

interface Output {
  reason: (typeof REASONS)[number];
  quote: string;
  sourceId: string;
  confidence: Confidence;
}

export const schema = defineSchema<Output>((value, fail) => {
  const o = strictObject(value, "output", ["reason", "quote", "sourceId", "confidence"], [], fail);
  if (!o) return;
  oneOf(o.reason, "output.reason", REASONS, fail);
  str(o.quote, "output.quote", fail, 1000);
  str(o.sourceId, "output.sourceId", fail, 200);
  if (!oneOf(o.confidence, "output.confidence", CONFIDENCE, fail) || o.confidence !== "low") return;
  return { ...(o as unknown as Output), reason: "unclear" };
});

/** `unclear` has no evidence to check; every other reason must quote its source verbatim. */
export function facts(output: Output): Fact[] {
  return output.reason === "unclear" ? [] : [{ quote: output.quote, sourceId: output.sourceId }];
}
