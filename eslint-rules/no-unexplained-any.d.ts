declare const rule: {
  meta: { type: string; messages: Record<string, string>; schema: unknown[] };
  create(context: unknown): Record<string, (node: unknown) => void>;
};
export default rule;
