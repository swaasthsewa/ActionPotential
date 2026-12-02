// Kiro hook H1 Parser guard (AC-R17.2, CR1-R9.2): when a file under src/modules/import-<name>/ is saved, run that importer's
// unit and property tests with node:test and, on failure, hand the failing case to the agent on stderr (Kiro shows the agent
// stderr when a hook exits non-zero).
// Usage: h1-parser-guard.ts [savedPath] [--dry-run[=<status>]]   (no path, or an unexpanded {{filePath}}: the hook event JSON
// on stdin names the file)
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isMain } from "../lib/files.ts";
import { ROOT, hookPath, runHook, toPosix, type HookContext } from "./lib.ts";

/** Test files per importer module. Keep in step with tests/unit; tests/unit/kiro-hooks.test.ts checks every file exists. */
export const IMPORTER_TESTS: Readonly<Record<string, readonly string[]>> = {
  "import-whatsapp": [
    "tests/unit/whatsapp-parser.test.ts",
    "tests/unit/whatsapp-parser-property.test.ts",
    "tests/unit/import-idempotency-property.test.ts",
  ],
  "import-mailbox": ["tests/unit/mailbox-parser.test.ts", "tests/unit/import-idempotency-property.test.ts"],
};

/** The importer module of a saved path (absolute, relative or Windows style), or undefined for other files. */
export function importerOf(path: string): string | undefined {
  return /(?:^|\/)src\/modules\/(import-[^/]+)\/.*\.ts$/.exec(toPosix(path))?.[1];
}

/** The part of a spec-reporter run that names the failing cases, or the last lines when that part is absent. */
export function failingPart(output: string, maxLines = 120): string {
  const i = output.indexOf("failing tests:");
  const lines = (i >= 0 ? output.slice(i) : output).split("\n");
  return lines.slice(-maxLines).join("\n");
}

export function h1ParserGuard(ctx: HookContext): number {
  const name = importerOf(hookPath(ctx));
  if (!name) return 0;
  const files = IMPORTER_TESTS[name];
  if (!files) {
    ctx.error(`H1: no tests are mapped for ${name}. Write its unit and property tests in tests/unit/ and add them to IMPORTER_TESTS in scripts/hooks/h1-parser-guard.ts.`);
    return 1;
  }
  const missing = files.filter((f) => !existsSync(join(ROOT, f)));
  if (missing.length) {
    ctx.error(`H1: test files for ${name} are missing: ${missing.join(", ")}`);
    return 1;
  }
  const r = ctx.run({ program: "node", args: ["--experimental-strip-types", "--test", "--test-reporter=spec", ...files], capture: true });
  if (r.status === 0) {
    ctx.log(`H1: ${name} tests passed (${files.join(", ")}).`);
    return 0;
  }
  ctx.error(failingPart(r.output));
  ctx.error(
    `H1: tests for ${name} failed. Read the first failing case above and explain which input broke which rule of the parser, then fix the parser or the test. Property tests print their seed; replay with FAST_CHECK_SEED=<seed>.`,
  );
  return 1;
}

if (isMain(import.meta.url)) runHook(h1ParserGuard);
