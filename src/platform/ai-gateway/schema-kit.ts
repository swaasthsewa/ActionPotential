// Tiny structural validators so purpose schemas need no dependency. Each result is Zod-compatible (safeParse).
import type { Schema } from "./index.ts";

export type Fail = (message: string) => void;

export function defineSchema<T>(validate: (value: unknown, fail: Fail) => T | void): Schema<T> {
  return {
    safeParse(value) {
      const problems: string[] = [];
      const out = validate(value, (m) => problems.push(m));
      if (problems.length) return { success: false, error: problems };
      return { success: true, data: (out === undefined ? value : out) as T };
    },
  };
}

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Requires a plain object with exactly these keys (optional ones may be absent). Returns it, or null after failing. */
export function strictObject(v: unknown, path: string, required: string[], optional: string[], fail: Fail): Record<string, unknown> | null {
  if (!isRecord(v)) {
    fail(`${path} must be an object`);
    return null;
  }
  for (const k of required) if (!(k in v)) fail(`${path}.${k} is required`);
  for (const k of Object.keys(v)) if (!required.includes(k) && !optional.includes(k)) fail(`${path}.${k} is not allowed`);
  return v;
}

export function str(v: unknown, path: string, fail: Fail, max = 2000): v is string {
  if (typeof v !== "string") return fail(`${path} must be a string`), false;
  if (v.length > max) return fail(`${path} is longer than ${max}`), false;
  return true;
}

export function oneOf<T extends string>(v: unknown, path: string, allowed: readonly T[], fail: Fail): v is T {
  if (typeof v !== "string" || !allowed.includes(v as T)) return fail(`${path} must be one of ${allowed.join(", ")}`), false;
  return true;
}

export function strArray(v: unknown, path: string, fail: Fail, maxItems = 50): v is string[] {
  if (!Array.isArray(v) || v.length > maxItems) return fail(`${path} must be a list of at most ${maxItems}`), false;
  let ok = true;
  v.forEach((x, i) => (str(x, `${path}[${i}]`, fail) ? undefined : (ok = false)));
  return ok;
}

export function array(v: unknown, path: string, fail: Fail, maxItems = 100): v is unknown[] {
  if (!Array.isArray(v) || v.length > maxItems) return fail(`${path} must be a list of at most ${maxItems}`), false;
  return true;
}

export const CONFIDENCE = ["low", "medium", "high"] as const;
export type Confidence = (typeof CONFIDENCE)[number];

export interface ExtractedFact {
  kind: string;
  value: string;
  quote: string;
  sourceId: string;
  confidence: Confidence;
}

/** Schema for `{ facts: [{kind, value, quote, sourceId, confidence}] }`, shared by chat_extract and email_extract. */
export function factsSchema(kinds: readonly string[]): Schema<{ facts: ExtractedFact[] }> {
  return defineSchema<{ facts: ExtractedFact[] }>((value, fail) => {
    const o = strictObject(value, "output", ["facts"], [], fail);
    if (!o || !array(o.facts, "output.facts", fail)) return;
    o.facts.forEach((f, i) => {
      const p = `output.facts[${i}]`;
      const r = strictObject(f, p, ["kind", "value", "quote", "sourceId", "confidence"], [], fail);
      if (!r) return;
      oneOf(r.kind, `${p}.kind`, kinds, fail);
      str(r.value, `${p}.value`, fail, 500);
      str(r.quote, `${p}.quote`, fail, 1000);
      str(r.sourceId, `${p}.sourceId`, fail, 200);
      oneOf(r.confidence, `${p}.confidence`, CONFIDENCE, fail);
    });
  });
}
