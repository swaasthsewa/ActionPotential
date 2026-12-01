// The TypeScript lint rules of task 1.1: no `any` without a comment that says why, and no non-null assertion on external
// data. AC-R33.1, AC-R33.3. Runs real code through ESLint's Linter with the TypeScript parser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Linter } from "eslint";
import tsParser from "@typescript-eslint/parser";
import noUnexplainedAny from "../../eslint-rules/no-unexplained-any.js";
import noExternalNonNull from "../../eslint-rules/no-external-non-null.js";

const linter = new Linter({ configType: "flat" });
const config = [
  {
    files: ["**/*.ts"],
    languageOptions: { parser: tsParser },
    linterOptions: { reportUnusedDisableDirectives: "off" },
    plugins: { ap: { rules: { "no-unexplained-any": noUnexplainedAny, "no-external-non-null": noExternalNonNull } } },
    rules: { "ap/no-unexplained-any": "error", "ap/no-external-non-null": "error" },
  },
  // The rule objects are plain ESLint rules; their .d.ts files type them loosely, so the config is cast once here.
] as unknown as Linter.Config[];

/** Rule ids reported for `code`, in order, with their line. */
function lint(code: string): string[] {
  return linter.verify(code, config, { filename: "src/x.ts" }).map((m) => `${m.line}:${m.ruleId ?? m.message}`);
}

test("no-unexplained-any flags any without a reason", () => {
  assert.deepEqual(lint("const a: any = 1;"), ["1:ap/no-unexplained-any"]);
  assert.deepEqual(lint("const b = x as any;"), ["1:ap/no-unexplained-any"]);
  assert.deepEqual(lint("type T = Record<string, any>;\ntype U = any[];"), ["1:ap/no-unexplained-any", "2:ap/no-unexplained-any"]);
  // A comment that does not say why: too short, an ESLint directive only, or two lines above.
  assert.deepEqual(lint("const c: any = 1; // ok"), ["1:ap/no-unexplained-any"]);
  assert.deepEqual(lint("// eslint-disable-next-line no-console\nconst d: any = 1;"), ["2:ap/no-unexplained-any"]);
  assert.deepEqual(lint("// the library type has no generic parameter\n\nconst e: any = 1;"), ["3:ap/no-unexplained-any"]);
});

test("no-unexplained-any accepts a reason on the same line or the line above", () => {
  assert.deepEqual(lint("const a: any = lib(); // lib returns an untyped value"), []);
  assert.deepEqual(lint("// pg types rows loosely, parsed below\nconst b: any = r;"), []);
  assert.deepEqual(lint("/*\n * The next.js type for this\n * callback is not exported.\n */\nconst c: any = f;"), []);
  assert.deepEqual(lint("const d = /* untyped JSON from the worker */ (x as any);"), []);
  assert.deepEqual(lint("const u: unknown = 1;"), []);
});

test("no-external-non-null flags assertions on JSON.parse results", () => {
  assert.deepEqual(lint("const a = JSON.parse(s)!;"), ["1:ap/no-external-non-null"]);
  assert.deepEqual(lint("const b = JSON.parse(s).user.name!;"), ["1:ap/no-external-non-null"]);
  assert.deepEqual(lint("const c = (JSON.parse(s) as T).items[0]!;"), ["1:ap/no-external-non-null"]);
});

test("no-external-non-null flags assertions on database rows", () => {
  assert.deepEqual(lint("const a = r.rows[0]!;"), ["1:ap/no-external-non-null"]);
  assert.deepEqual(lint("async function f() { return (await tx.query(q)).rows[0]!.id; }"), ["1:ap/no-external-non-null"]);
  assert.deepEqual(lint("const c = res.rows[0]?.id!;"), ["1:ap/no-external-non-null"]);
  assert.deepEqual(lint("const d = res.rows.at(-1)!;\nconst e = res.rows!;"), ["1:ap/no-external-non-null", "2:ap/no-external-non-null"]);
  // A view model's rows or a fake store's Map named rows are not query results.
  assert.deepEqual(lint("const f = v.rows.find((r) => r.id === 'x')!;\nconst g = m.rows.get(id)!.counts;"), []);
});

test("no-external-non-null flags assertions on request data", () => {
  assert.deepEqual(lint("async function f(req: Request) { return (await req.formData()).get('persona')!; }"), ["1:ap/no-external-non-null"]);
  assert.deepEqual(lint("const a = form.get('email')!;"), ["1:ap/no-external-non-null"]);
  assert.deepEqual(lint("const b = req.headers.get('host')!;"), ["1:ap/no-external-non-null"]);
  assert.deepEqual(lint("async function g() { return (await headers()).get('host')!; }"), ["1:ap/no-external-non-null"]);
  assert.deepEqual(lint("const c = searchParams.error!;"), ["1:ap/no-external-non-null"]);
  assert.deepEqual(lint("const d = request.url!;"), ["1:ap/no-external-non-null"]);
});

test("no-external-non-null flags assertions on process.env", () => {
  assert.deepEqual(lint("const a = process.env.DATABASE_URL!;"), ["1:ap/no-external-non-null"]);
  assert.deepEqual(lint("const b = process.env['AUTH_SECRET']!;"), ["1:ap/no-external-non-null"]);
});

test("no-external-non-null leaves other non-null assertions alone", () => {
  assert.deepEqual(lint("const a = items[0]!;"), []);
  assert.deepEqual(lint("const b = byId.get(id)!;"), []);
  assert.deepEqual(lint("const c = /x(y)/.exec(s)![1];"), []);
  assert.deepEqual(lint("const d = rowsById.get(k)!.name;"), []);
  assert.deepEqual(lint("const e = parse(s)!;"), []);
});
