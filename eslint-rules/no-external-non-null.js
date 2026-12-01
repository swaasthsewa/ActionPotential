// Flags a non-null assertion (`x!`) on external data (task 1.1, AC-R33.1). External data can be absent at run time whatever
// its static type, so it must be checked (AC-R33.3), not asserted. The rule is narrow on purpose; "external data" means:
//   1. the result of `JSON.parse(...)`, and anything read through it: `JSON.parse(s)!`, `JSON.parse(s).a.b!`
//   2. database rows (node-postgres QueryResult): `x.rows!`, and anything read through an index into `.rows` or `.rows.at()`:
//      `r.rows[0]!`, `(await q()).rows[0]!.id`, `r.rows.at(-1)!`. Methods such as `rows.find()` or `rows.get()` are not matched.
//   3. request data: anything read through an identifier named `req`, `request` or `searchParams`, and `.get()` / `.getAll()`
//      on form data or headers: a `.formData()` result, an identifier named `form` or `formData`, or a `headers()` /
//      `cookies()` result (Next.js): `(await req.formData()).get("x")!`, `form.get("x")!`, `(await headers()).get("host")!`
//   4. the environment: anything read through `process.env`: `process.env.X!`
// Not flagged: other non-null assertions (array indexes, `Map.get`, regex matches); they are the type checker's business.
const REQUEST_ROOTS = new Set(["req", "request", "searchParams"]);
const FORM_NAMES = new Set(["form", "formData"]);
const NEXT_READERS = new Set(["headers", "cookies"]);

const unwrap = (n) => {
  while (n && (n.type === "AwaitExpression" || n.type === "TSNonNullExpression" || n.type === "ChainExpression" || n.type === "TSAsExpression" || n.type === "TSSatisfiesExpression")) {
    n = n.type === "AwaitExpression" ? n.argument : n.expression;
  }
  return n;
};
const propName = (m) => (!m.computed && m.property?.type === "Identifier" ? m.property.name : m.property?.type === "Literal" ? String(m.property.value) : undefined);
const isMember = (n, obj, prop) => n?.type === "MemberExpression" && n.object?.type === "Identifier" && n.object.name === obj && propName(n) === prop;

/** True when `n` is a form-data or headers object. */
function isFormSource(n) {
  n = unwrap(n);
  if (n?.type === "Identifier") return FORM_NAMES.has(n.name);
  if (n?.type === "CallExpression") {
    const c = n.callee;
    if (c.type === "MemberExpression" && propName(c) === "formData") return true;
    if (c.type === "Identifier" && NEXT_READERS.has(c.name)) return true;
  }
  return false;
}

/** The kind of external data the expression reads, or undefined. Walks the member and call chain down to its root. */
export function externalKind(node) {
  let n = unwrap(node);
  const top = n;
  const rowsOf = (m) => m?.type === "MemberExpression" && propName(m) === "rows";
  while (n) {
    if (n.type === "MemberExpression") {
      if (isMember(n, "process", "env")) return "process.env";
      // `r.rows!` itself, or an index into it: `r.rows[0]`. Methods on a `rows` collection (`rows.find`, `rows.get`) are not pg.
      if ((n === top && rowsOf(n)) || (n.computed && rowsOf(unwrap(n.object)))) return "database rows";
      n = unwrap(n.object);
    } else if (n.type === "CallExpression") {
      const c = n.callee;
      if (isMember(c, "JSON", "parse")) return "JSON.parse";
      if (c.type === "MemberExpression" && propName(c) === "at" && rowsOf(unwrap(c.object))) return "database rows";
      if (c.type === "MemberExpression" && (propName(c) === "get" || propName(c) === "getAll") && isFormSource(c.object)) return "request data";
      if (c.type === "MemberExpression" && propName(c) === "formData") return "request data";
      n = c.type === "MemberExpression" ? unwrap(c.object) : undefined;
    } else if (n.type === "Identifier") {
      return REQUEST_ROOTS.has(n.name) ? "request data" : undefined;
    } else {
      return undefined;
    }
  }
  return undefined;
}

export default {
  meta: {
    type: "problem",
    messages: { noExternalNonNull: "Do not assert non-null on {{kind}}; check the value and handle the missing case." },
    schema: [],
  },
  create(context) {
    return {
      TSNonNullExpression(node) {
        const kind = externalKind(node.expression);
        if (kind) context.report({ node, messageId: "noExternalNonNull", data: { kind } });
      },
    };
  },
};
