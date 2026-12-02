// Structured JSON logging (AC-R32.1, AC-R32.2, AC-R27.2): request ids, masked keys and personal fields,
// query strings masked in URLs.
import { randomUUID } from "node:crypto";
import { systemNow } from "../clock/index.ts";

const SECRET_KEY = /(key|secret|token|password|authorization|cookie|signature|seed|pepper)/i;
// Identifiers that name a key or token without holding it, and AI token counts (CR-A01: `tokens`, `inputTokens`,
// `input_tokens`, `outputTokens`, `output_tokens`), which are numbers and are logged as they are.
const SAFE_KEY = /^(idempotency_?key|(signing_?)?key_?id|signing_?key_?id|((input|output)_?)?tokens)$/i;
/** A token count key is shown only when its value is a number: a string under such a key may still be a secret. */
const COUNT_KEY = /^((input|output)_?)?tokens$/i;
const PERSONAL_KEY = /^(email|phone|name|display_name|displayName|text|body|address|contact|guardian)$/i;
const MASK = "[masked]";

export function maskUrl(value: string): string {
  return value.replace(/\?[^\s#"']*/g, "?[masked]");
}

export function mask(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return maskUrl(value);
  if (value === null || typeof value !== "object") return value;
  if (depth > 6) return MASK;
  if (Array.isArray(value)) return value.map((v) => mask(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const countNotNumber = COUNT_KEY.test(k) && typeof v !== "number";
    out[k] = (SECRET_KEY.test(k) && (!SAFE_KEY.test(k) || countNotNumber)) || PERSONAL_KEY.test(k) ? MASK : mask(v, depth + 1);
  }
  return out;
}

export type Level = "debug" | "info" | "warn" | "error";
export type Sink = (line: string) => void;

export interface Logger {
  requestId: string;
  child(requestId: string): Logger;
  log(level: Level, msg: string, fields?: Record<string, unknown>): void;
}

export function newRequestId(): string {
  return randomUUID();
}

export function createLogger(sink: Sink, requestId: string = newRequestId(), time: () => string = () => systemNow().toISOString()): Logger {
  return {
    requestId,
    child: (id) => createLogger(sink, id, time),
    log(level, msg, fields = {}) {
      sink(JSON.stringify({ ...(mask(fields) as object), time: time(), level, request_id: requestId, msg: maskUrl(msg) }));
    },
  };
}
