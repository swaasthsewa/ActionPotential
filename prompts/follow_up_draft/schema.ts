// follow_up_draft output (AC-R11). Same shape and guard as revival_draft, with a longer body allowance.
import { defineSchema, str, strArray, strictObject } from "../../src/platform/ai-gateway/schema-kit.ts";
import { draftGuard } from "../../src/platform/ai-gateway/draft-guard.ts";

interface Output {
  body: string;
  evidence_refs: string[];
}

export const MAX_WORDS = 120;

export const schema = defineSchema<Output>((value, fail) => {
  const o = strictObject(value, "output", ["body", "evidence_refs"], [], fail);
  if (!o) return;
  str(o.body, "output.body", fail, 1800);
  strArray(o.evidence_refs, "output.evidence_refs", fail, 20);
});

export const guard = draftGuard<Output>(MAX_WORDS);
