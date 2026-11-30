// Minimal MCP JSON-RPC 2.0 adapter over newline-delimited messages (initialize, tools/list, tools/call). No SDK is needed
// for these three methods. The MCP_Key comes from the process that starts the adapter (the Kiro power passes it by environment
// reference), never from the model's arguments.
import { PURPOSES } from "../src/modules/drafts/index.ts";
import { TOOL_DESCRIPTIONS, TOOL_NAMES, type McpServer } from "./server.ts";

export const PROTOCOL_VERSION = "2024-11-05";

const SCHEMAS: Record<string, Record<string, unknown>> = {
  today: {},
  search_people: { query: { type: "string", maxLength: 200 } },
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

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: { name?: unknown; arguments?: unknown };
}

/** Handles one message. Returns the response line, or null for a notification. */
export async function handleRpc(server: McpServer, key: string | null, line: string): Promise<string | null> {
  let req: RpcRequest;
  try {
    req = JSON.parse(line) as RpcRequest;
  } catch {
    return JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  }
  if (!req || typeof req !== "object" || typeof req.method !== "string") {
    return JSON.stringify({ jsonrpc: "2.0", id: req?.id ?? null, error: { code: -32600, message: "Invalid request" } });
  }
  if (req.id === undefined) return null;
  const reply = (result: unknown) => JSON.stringify({ jsonrpc: "2.0", id: req.id, result });
  switch (req.method) {
    case "initialize":
      return reply({ protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: "action-potential", version: "0.0.0" } });
    case "tools/list":
      return reply({ tools: toolList() });
    case "tools/call": {
      const name = typeof req.params?.name === "string" ? req.params.name : "";
      let r: Awaited<ReturnType<McpServer["call"]>>;
      try {
        r = await server.call(key, name, req.params?.arguments);
      } catch {
        // Never leak internals to the client; the process owner sees the failure in its own logs.
        return JSON.stringify({ jsonrpc: "2.0", id: req.id, error: { code: -32603, message: "Internal error" } });
      }
      const text = JSON.stringify(r.ok ? r.data : { refused: r.kind, message: r.message });
      return reply({ content: [{ type: "text", text }], isError: !r.ok });
    }
    default:
      return JSON.stringify({ jsonrpc: "2.0", id: req.id, error: { code: -32601, message: "Method not found" } });
  }
}
