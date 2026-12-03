// Minimal MCP JSON-RPC 2.0 adapter over newline-delimited messages (initialize, tools/list, tools/call). No SDK is needed
// for these three methods. The MCP_Key comes from the process that starts the adapter (the Kiro power passes it by environment
// reference), never from the model's arguments.
import { PURPOSES } from "../src/modules/drafts/index.ts";
import { TOOL_DESCRIPTIONS, TOOL_NAMES, type McpServer } from "./server.ts";

export const PROTOCOL_VERSION = "2024-11-05";

const SCHEMAS: Record<string, Record<string, unknown>> = {
  today: {},
  search_people: { query: { type: "string", maxLength: 200 } },
  people_without_basis: {},
  get_timeline: { personId: { type: "string" } },
  import_status: { importId: { type: "string" } },
  explain_consent: { personId: { type: "string" } },
  revival_candidates: {},
  draft_follow_up: {
    personId: { type: "string" },
    channel: { type: "string", enum: ["email", "whatsapp"] },
    purpose: { type: "string", enum: [...PURPOSES] },
    body: { type: "string" },
    subject: { type: "string" },
  },
  verify_ledger: {},
};
const REQUIRED: Record<string, string[]> = {
  search_people: ["query"],
  get_timeline: ["personId"],
  explain_consent: ["personId"],
  draft_follow_up: ["personId", "channel", "body"],
};

export const toolList = () =>
  TOOL_NAMES.map((name) => ({
    name,
    description: TOOL_DESCRIPTIONS[name],
    inputSchema: { type: "object", properties: SCHEMAS[name], required: REQUIRED[name] ?? [], additionalProperties: false },
  }));

/** A JSON-RPC id this server echoes: a string, a finite number or null (JSON-RPC 2.0 section 4). */
type RpcId = string | number | null;
const isId = (v: unknown): v is RpcId => v === null || typeof v === "string" || (typeof v === "number" && Number.isFinite(v));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Ids longer than this are refused instead of echoed, so a reply never carries a large client value back. */
export const MAX_ID_CHARS = 200;

const rpcError = (id: RpcId, code: number, message: string): string => JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } });

/**
 * Handles one message. Returns the response line, or null for a notification.
 * Framing (CR2-R39.1, CR-M01): a message must be one JSON object with `"jsonrpc": "2.0"` and a string `method`; an `id`, when
 * present, must be a string, a finite number or null; `params`, when present, must be an object. Batches (arrays) are refused
 * with -32600, because the stdio client sends one message per line. A malformed message never reaches a tool.
 */
export async function handleRpc(server: McpServer, key: string | null, line: string): Promise<string | null> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return rpcError(null, -32700, "Parse error");
  }
  if (!isObject(parsed)) return rpcError(null, -32600, "Invalid request");
  const hasId = Object.hasOwn(parsed, "id");
  const rawId = parsed.id;
  const idOk = !hasId || (isId(rawId) && (typeof rawId !== "string" || rawId.length <= MAX_ID_CHARS));
  // An id that cannot be echoed is answered with id null, as JSON-RPC asks when the id cannot be read.
  const id: RpcId = hasId && idOk ? (rawId as RpcId) : null;
  if (!idOk || parsed.jsonrpc !== "2.0" || typeof parsed.method !== "string" || parsed.method === "" || (Object.hasOwn(parsed, "params") && !isObject(parsed.params))) {
    return rpcError(id, -32600, "Invalid request");
  }
  // A notification (no id) gets no reply, whatever its method.
  if (!hasId) return null;
  const req = { id, method: parsed.method, params: (parsed.params ?? {}) as Record<string, unknown> };
  const reply = (result: unknown) => JSON.stringify({ jsonrpc: "2.0", id: req.id, result });
  switch (req.method) {
    case "initialize":
      return reply({ protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: "action-potential", version: "0.0.0" } });
    case "tools/list":
      return reply({ tools: toolList() });
    case "tools/call": {
      const name = req.params.name;
      const args = req.params.arguments;
      if (typeof name !== "string" || name === "" || name.length > 64) return rpcError(req.id, -32602, "Invalid params: `name` must be a tool name");
      if (args !== undefined && !isObject(args)) return rpcError(req.id, -32602, "Invalid params: `arguments` must be an object");
      let r: Awaited<ReturnType<McpServer["call"]>>;
      try {
        r = await server.call(key, name, args);
      } catch {
        // Never leak internals to the client; the process owner sees the failure in its own logs.
        return rpcError(req.id, -32603, "Internal error");
      }
      const text = JSON.stringify(r.ok ? r.data : { refused: r.kind, message: r.message });
      return reply({ content: [{ type: "text", text }], isError: !r.ok });
    }
    default:
      return rpcError(req.id, -32601, "Method not found");
  }
}
