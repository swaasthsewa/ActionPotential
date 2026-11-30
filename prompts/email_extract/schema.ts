// email_extract output: same shape and the same verbatim-quote rule as chat_extract (AC-R28.4).
import { factsSchema } from "../../src/platform/ai-gateway/schema-kit.ts";

export const KINDS = ["person", "organisation", "need", "price", "promise", "objection", "stage_hint"] as const;
export const schema = factsSchema(KINDS);
