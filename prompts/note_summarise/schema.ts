// note_summarise output (AC-R28.4). No guard beyond the schema and the gateway's secret and prompt-leak scans.
import { defineSchema, str, strArray, strictObject } from "../../src/platform/ai-gateway/schema-kit.ts";

interface Output {
  summary: string;
  tags: string[];
  promise: string | null;
}

export const schema = defineSchema<Output>((value, fail) => {
  const o = strictObject(value, "output", ["summary", "tags", "promise"], [], fail);
  if (!o) return;
  str(o.summary, "output.summary", fail, 1000);
  strArray(o.tags, "output.tags", fail, 10);
  if (o.promise !== null) str(o.promise, "output.promise", fail, 300);
});
