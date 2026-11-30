// Flags raw hex colours in components/ and app/ so colour comes from design tokens (AC-R34).
const SCOPE = /(^|[\\/])(components|app)[\\/]/;
const HEX = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;

export default {
  meta: { type: "problem", messages: { noRawHex: "Use a colour token (var(--color-*)), not a raw hex value." }, schema: [] },
  create(context) {
    const file = context.filename ?? context.getFilename();
    if (!SCOPE.test(file)) return {};
    const check = (node, value) => {
      if (typeof value === "string" && HEX.test(value)) context.report({ node, messageId: "noRawHex" });
    };
    return {
      Literal(node) {
        check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value?.cooked);
      },
    };
  },
};
