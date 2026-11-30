// chat_extract output (AC-R28.4). Every fact carries a quote that must occur verbatim in its source (AC-P10, checked by the gateway).
import { factsSchema } from "../../src/platform/ai-gateway/schema-kit.ts";

export const KINDS = ["person", "organisation", "need", "price", "promise", "objection", "stage_hint"] as const;
export const schema = factsSchema(KINDS);
