// Kiro hook H1 Parser guard (AC-R17.2): when a file under src/modules/import-<name>/ is saved, run that importer's unit and
// property tests with node:test and, on failure, hand the failing case to the agent on stderr (Kiro shows the agent stderr
// when a hook exits non-zero).
// Usage: h1-parser-guard.ts [savedPath]   (no path, or an unexpanded {{filePath}}: read the hook event JSON from stdin)
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isMain } from "../lib/files.ts";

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
  return /(?:^|\/)src\/modules\/(import-[^/]+)\/.*\.ts$/.exec(path.replace(/\\/g, "/"))?.[1];
}

/** The saved path from the hook event JSON. Kiro's payload field name is not documented, so accept the common ones. */
export function pathFromEvent(raw: string): string {
  let j: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") j = parsed as Record<string, unknown>;
  } catch {
    return "";
  }
  const input = j.tool_input && typeof j.tool_input === "object" ? (j.tool_input as Record<string, unknown>) : {};
  for (const v of [j.file_path, j.filePath, j.path, input.path, input.file_path]) if (typeof v === "string" && v) return v;
  return "";
}

/** The part of a spec-reporter run that names the failing cases, or the last lines when that part is absent. */
export function failingPart(output: string, maxLines = 120): string {
  const i = output.indexOf("failing tests:");
  const lines = (i >= 0 ? output.slice(i) : output).split("\n");
  return lines.slice(-maxLines).join("\n");
}

function readStdin(): string {
  if (process.stdin.isTTY) return "";
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function main(): number {
  const arg = process.argv.slice(2).find((a) => a !== "--" && !a.includes("{{"));
  const saved = arg ?? pathFromEvent(readStdin());
  const name = importerOf(saved);
  if (!name) return 0;
  const files = IMPORTER_TESTS[name];
  if (!files) {
    console.error(`H1: no tests are mapped for ${name}. Write its unit and property tests in tests/unit/ and add them to IMPORTER_TESTS in scripts/hooks/h1-parser-guard.ts.`);
    return 1;
  }
  const missing = files.filter((f) => !existsSync(f));
  if (missing.length) {
    console.error(`H1: test files for ${name} are missing: ${missing.join(", ")}`);
    return 1;
  }
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--test", "--test-reporter=spec", ...files], { encoding: "utf8" });
  if (r.status === 0) {
    console.log(`H1: ${name} tests passed (${files.join(", ")}).`);
    return 0;
  }
  console.error(failingPart(`${r.stdout ?? ""}\n${r.stderr ?? ""}`));
  console.error(
    `H1: tests for ${name} failed. Read the first failing case above and explain which input broke which rule of the parser, then fix the parser or the test. Property tests print their seed; replay with FAST_CHECK_SEED=<seed>.`,
  );
  return 1;
}

if (isMain(import.meta.url)) process.exit(main());
