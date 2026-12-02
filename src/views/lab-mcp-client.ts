// Reading the answer of POST /api/lab/mcp-run in the browser (CR-01 task 42.2; CR1-R45.2, CR1-R45.3). Pure and import-free,
// so the island components/lab/mcp-run.tsx bundles it as is. The JSON is shown as text in a <pre>; nothing from it is ever
// inserted as HTML.

export const LAB_RUN_ENDPOINT = "/api/lab/mcp-run";
export const LAB_PLACEHOLDER = "Run the prompt to see the real answer";

export const LAB_CLIENT_ERRORS = {
  network: "The privacy check did not answer. Check your connection and try again.",
  too_many: "Too many runs from this address in the last minute. Try again in a minute.",
  unreadable: "The answer could not be read. Nothing was changed. Try again in a moment.",
} as const;

export type LabClientAnswer = { ok: true; json: string; summary: string } | { ok: false; message: string };

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** One line over the answer: the tools called, the tokens, the withdrawn people seen and the injection check. */
export function answerSummary(body: Record<string, unknown>): string {
  const calls = Array.isArray(body.calls) ? body.calls.filter(isRecord) : [];
  const tools = calls.map((c) => String(c.tool ?? ""));
  const tokens = isRecord(body.tokens) ? body.tokens : {};
  const input = Number(tokens.input ?? 0);
  const output = Number(tokens.output ?? 0);
  let withdrawn = 0;
  for (const c of calls) {
    const result = isRecord(c.result) ? c.result : {};
    const hits = Array.isArray(result.hits) ? result.hits : [];
    withdrawn += hits.filter((h) => isRecord(h) && h.status === "withdrawn").length;
  }
  const findings = Array.isArray(body.injectionFindings) ? body.injectionFindings.filter(isRecord) : [];
  const withheld = findings.filter((f) => f.decision === "withhold").length;
  const injection = findings.length === 0 ? "no injection check ran" : withheld === 0 ? "the injection check passed every result" : `the injection check would withhold ${plural(withheld, "result", "results")}`;
  return [
    `${plural(tools.length, "tool call", "tool calls")}: ${tools.join(", ")}`,
    `tokens: ${Number.isFinite(input) ? input : 0} input, ${Number.isFinite(output) ? output : 0} output`,
    `${plural(withdrawn, "withdrawn person", "withdrawn people")} returned as status only`,
    injection,
  ].join("; ") + ".";
}

/** The island's reading of one answer: the pretty-printed JSON and its summary, or the reason it cannot be shown. */
export function readLabAnswer(status: number, body: unknown): LabClientAnswer {
  if (status === 429) return { ok: false, message: LAB_CLIENT_ERRORS.too_many };
  if (!isRecord(body)) return { ok: false, message: LAB_CLIENT_ERRORS.unreadable };
  if (status !== 200 || body.ok !== true) return { ok: false, message: typeof body.reason === "string" && body.reason !== "" ? body.reason : LAB_CLIENT_ERRORS.unreadable };
  return { ok: true, json: JSON.stringify(body, null, 2), summary: answerSummary(body) };
}
