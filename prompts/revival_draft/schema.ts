// revival_draft output (AC-R10.6b, AC-R10.6c, AC-R11). Body is 70 words or fewer. See draftGuard for the rules.
import { defineSchema, str, strArray, strictObject } from "../../src/platform/ai-gateway/schema-kit.ts";
import { draftGuard } from "../../src/platform/ai-gateway/draft-guard.ts";

interface Output {
  body: string;
  evidence_refs: string[];
}

export const MAX_WORDS = 70;

export const schema = defineSchema<Output>((value, fail) => {
  const o = strictObject(value, "output", ["body", "evidence_refs"], [], fail);
  if (!o) return;
  str(o.body, "output.body", fail, 1200);
  strArray(o.evidence_refs, "output.evidence_refs", fail, 20);
});

export const guard = draftGuard<Output>(MAX_WORDS);
