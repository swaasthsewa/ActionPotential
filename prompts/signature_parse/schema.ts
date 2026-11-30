// signature_parse output (AC-R28.4). Rules run first; the model is used only when they fail. The guard keeps every
// returned value tied to the signature text.
import type { PurposeInput } from "../../src/platform/ai-gateway/index.ts";
import { defineSchema, str, strArray, strictObject } from "../../src/platform/ai-gateway/schema-kit.ts";

interface Output {
  title?: string;
  phones: string[];
  organisation?: string;
  website?: string;
}

export const schema = defineSchema<Output>((value, fail) => {
  const o = strictObject(value, "output", ["phones"], ["title", "organisation", "website"], fail);
  if (!o) return;
  strArray(o.phones, "output.phones", fail, 10);
  for (const k of ["title", "organisation", "website"]) if (o[k] !== undefined) str(o[k], `output.${k}`, fail, 300);
});

const squash = (s: string) => s.toLowerCase().replace(/[\s\-().,]/g, "");

export function guard(output: Output, input: PurposeInput): string | null {
  const text = squash(input.sources.map((s) => s.text).join("\n"));
  const values = [output.title, output.organisation, output.website, ...output.phones].filter((v): v is string => typeof v === "string");
  for (const v of values) if (!text.includes(squash(v))) return `value "${v}" does not occur in the signature`;
  return null;
}
