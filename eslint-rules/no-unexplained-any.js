// Flags the `any` type unless a comment says why (task 1.1, AC-R33.1).
// Accepted: a comment on the same line as the `any`, or a comment that ends on the line directly above it, whose text has
// at least three words once ESLint directives are removed. Covers every `any` keyword: `: any`, `as any`, `any[]`,
// `Array<any>`, `Record<string, any>`. Prefer `unknown` and narrowing; use `any` only when a library type forces it.
const MIN_WORDS = 3;
const DIRECTIVE = /^\s*(eslint(-disable(-next-line|-line)?|-enable)?|global|globals|exported)\b.*$/s;

function saysWhy(text) {
  const t = text.replace(DIRECTIVE, "").replace(/^[\s*]+/gm, " ").trim();
  return t.split(/\s+/).filter((w) => /[A-Za-z]/.test(w)).length >= MIN_WORDS;
}

export default {
  meta: {
    type: "suggestion",
    messages: { noUnexplainedAny: "Use `unknown`, or add a comment on this line or the line above that says why `any` is needed." },
    schema: [],
  },
  create(context) {
    const source = context.sourceCode ?? context.getSourceCode();
    const comments = source.getAllComments();
    return {
      TSAnyKeyword(node) {
        const line = node.loc.start.line;
        const ok = comments.some((c) => (c.loc.start.line <= line && c.loc.end.line >= line) || c.loc.end.line === line - 1 ? saysWhy(c.value) : false);
        if (!ok) context.report({ node, messageId: "noUnexplainedAny" });
      },
    };
  },
};
