// The "Create key" island's pure part (CR-01 task 52.3, original task 34, CR-U07). No imports, so the browser bundle stays free
// of server code (tests/unit/client-imports.test.ts). The route answers JSON to a request that asks for it (CREATE_ACCEPT); the
// island shows the key once, in a read-only box, and keeps it only in its own state.

/** The Accept header the island sends; without it the route answers its plain HTML page (the no-script path). */
export const CREATE_ACCEPT = "application/json";

export const KEY_COPIED = "Copied the MCP key";
export const COPY_REFUSED = "This browser did not allow copying. Select the key in the box and copy it yourself.";

/** `href`: a page to open for the words, after a refusal the server explains there (a plan limit, CR1-R56.5). */
export type CreateKeyOutcome = { ok: true; key: string; notice: string; replaced: boolean } | { ok: false; message: string; href?: string };

export const CREATE_FAILED = "The key could not be created right now. Nothing was changed. Try again in a moment.";
export const CREATE_REFUSED = "Only the owner of the workspace can create an MCP key. Ask the owner to create one.";
/** The plan's mcp_keys limit refused the key (code limit_mcp_keys): the tab shows why, when and what with the plan's numbers. */
export const CREATE_LIMITED = "This workspace has as many MCP keys as its plan allows. Opening the details.";
export const LIMIT_CODE = "limit_mcp_keys";
export const LIMIT_HREF = `/admin?tab=integrations&error=${LIMIT_CODE}`;

const KEY_SHAPE = /^apmcp_[A-Za-z0-9_-]{16,190}$/;

/** Reads the route's answer. Anything unexpected becomes the fixed failure text; the server's words are never shown. */
export function createKeyOutcome(status: number, body: unknown): CreateKeyOutcome {
  if (status === 403 && (body as { code?: unknown } | null)?.code === LIMIT_CODE) return { ok: false, message: CREATE_LIMITED, href: LIMIT_HREF };
  if (status === 403) return { ok: false, message: CREATE_REFUSED };
  if (status !== 200 || !body || typeof body !== "object") return { ok: false, message: CREATE_FAILED };
  const b = body as Record<string, unknown>;
  if (typeof b.key !== "string" || !KEY_SHAPE.test(b.key) || typeof b.notice !== "string") return { ok: false, message: CREATE_FAILED };
  return { ok: true, key: b.key, notice: b.notice, replaced: b.replaced === true };
}

/** The button's words: a second key replaces the first, so the label says so. */
export const createKeyLabel = (hasActiveKey: boolean): string => (hasActiveKey ? "Create a new key" : "Create key");

export const REPLACE_WARNING = "Creating a new key stops the current key working at once.";
