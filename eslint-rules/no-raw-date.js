// Flags Date.now() and argument-less new Date() outside src/platform/clock (AC-R27.7, AC-R27.8).
const ALLOWED = /(^|[\\/])src[\\/]platform[\\/]clock[\\/]/;

export default {
  meta: { type: "problem", messages: { noRawDate: "Read time through src/platform/clock." }, schema: [] },
  create(context) {
    const file = context.filename ?? context.getFilename();
    if (ALLOWED.test(file)) return {};
    return {
      CallExpression(node) {
        const c = node.callee;
        if (c?.type === "MemberExpression" && c.object?.type === "Identifier" && c.object.name === "Date" && c.property?.name === "now") {
          context.report({ node, messageId: "noRawDate" });
        }
      },
      NewExpression(node) {
        if (node.callee?.type === "Identifier" && node.callee.name === "Date" && node.arguments.length === 0) {
          context.report({ node, messageId: "noRawDate" });
        }
      },
    };
  },
};
