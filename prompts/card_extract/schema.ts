// card_extract output (AC-R28.4, AC-R28.6a). The Vision port reads each card region; the gateway receives one source per
// region (id = region id, text = what the reader saw there). A field's value must be visible in the region it names.
// CR-02 W3-E11 (CR2-R43.1): the regions may come from both sides of a card, and values may be in Devanagari or Tamil; the guard
// is the same for every script (a value is kept only as printed in its region).
import type { PurposeInput } from "../../src/platform/ai-gateway/index.ts";
import { array, defineSchema, oneOf, str, strictObject } from "../../src/platform/ai-gateway/schema-kit.ts";

export const FIELD_NAMES = ["name", "title", "organisation", "phone", "email", "website", "address"] as const;

interface Field {
  name: string;
  value: string;
  confidence: number;
  region: string;
}
interface Output {
  fields: Field[];
  unreadable?: boolean;
}

export const schema = defineSchema<Output>((value, fail) => {
  const o = strictObject(value, "output", ["fields"], ["unreadable"], fail);
  if (!o) return;
  if (o.unreadable !== undefined && typeof o.unreadable !== "boolean") fail("output.unreadable must be a boolean");
  if (!array(o.fields, "output.fields", fail, 30)) return;
  o.fields.forEach((f, i) => {
    const p = `output.fields[${i}]`;
    const r = strictObject(f, p, ["name", "value", "confidence", "region"], [], fail);
    if (!r) return;
    oneOf(r.name, `${p}.name`, FIELD_NAMES, fail);
    str(r.value, `${p}.value`, fail, 300);
    str(r.region, `${p}.region`, fail, 100);
    if (typeof r.confidence !== "number" || r.confidence < 0 || r.confidence > 1) fail(`${p}.confidence must be a number from 0 to 1`);
  });
});

// NFC first, so a value and its region compare alike however the reader composed Devanagari or Tamil letters (CR2-R43.1).
const squash = (s: string) => s.normalize("NFC").toLowerCase().replace(/[\s\-().,]/g, "");

/** A value not visible in its region is rejected. */
export function guard(output: Output, input: PurposeInput): string | null {
  for (const f of output.fields) {
    const region = input.sources.find((s) => s.id === f.region);
    if (!region) return `field ${f.name} names unknown region ${f.region}`;
    if (f.value.length === 0 || !squash(region.text).includes(squash(f.value))) return `field ${f.name} value is not visible in region ${f.region}`;
  }
  return null;
}
