declare const rule: {
  meta: { type: string; messages: Record<string, string>; schema: unknown[] };
  create(context: unknown): Record<string, (node: unknown) => void>;
};
export default rule;
/** The kind of external data an expression node reads ("JSON.parse", "database rows", "request data", "process.env"), or undefined. */
export function externalKind(node: unknown): string | undefined;
