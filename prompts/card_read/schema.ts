// card_read output (task 21.1, AC-R4.3, AC-R28.6a): the Vision port's reading of one card photo, as text regions with boxes.
// The regions then go to card_extract through the AI_Gateway, which runs the Injection_Check on their text.
import { array, defineSchema, str, strictObject } from "../../src/platform/ai-gateway/schema-kit.ts";

export interface Region {
  id: string;
  text: string;
  box: { x: number; y: number; width: number; height: number };
}
export interface Output {
  regions: Region[];
  unreadable?: boolean;
}

const fraction = (v: unknown, path: string, fail: (m: string) => void) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) fail(`${path} must be a number from 0 to 1`);
};

export const schema = defineSchema<Output>((value, fail) => {
  const o = strictObject(value, "output", ["regions"], ["unreadable"], fail);
  if (!o) return;
  if (o.unreadable !== undefined && typeof o.unreadable !== "boolean") fail("output.unreadable must be a boolean");
  if (!array(o.regions, "output.regions", fail, 30)) return;
  const ids = new Set<string>();
  o.regions.forEach((r, i) => {
    const p = `output.regions[${i}]`;
    const x = strictObject(r, p, ["id", "text", "box"], [], fail);
    if (!x) return;
    str(x.id, `${p}.id`, fail, 20);
    str(x.text, `${p}.text`, fail, 300);
    if (typeof x.id === "string") {
      if (ids.has(x.id)) fail(`${p}.id repeats ${x.id}`);
      ids.add(x.id);
    }
    const b = strictObject(x.box, `${p}.box`, ["x", "y", "width", "height"], [], fail);
    if (!b) return;
    for (const k of ["x", "y", "width", "height"] as const) fraction(b[k], `${p}.box.${k}`, fail);
  });
});
