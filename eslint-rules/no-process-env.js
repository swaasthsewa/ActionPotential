// Flags process.env anywhere except src/platform/config (AC-R27.1).
const ALLOWED = /(^|[\\/])src[\\/]platform[\\/]config[\\/]/;

export default {
  meta: { type: "problem", messages: { noEnv: "Read the environment only through src/platform/config." }, schema: [] },
  create(context) {
    const file = context.filename ?? context.getFilename();
    if (ALLOWED.test(file)) return {};
    return {
      MemberExpression(node) {
        if (node.object?.type === "Identifier" && node.object.name === "process" && node.property?.name === "env") {
          context.report({ node, messageId: "noEnv" });
        }
      },
    };
  },
};
