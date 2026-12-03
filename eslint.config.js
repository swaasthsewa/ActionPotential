import tsParser from "@typescript-eslint/parser";
import noProcessEnv from "./eslint-rules/no-process-env.js";
import noRawDate from "./eslint-rules/no-raw-date.js";
import noRawHex from "./eslint-rules/no-raw-hex.js";
import noUnexplainedAny from "./eslint-rules/no-unexplained-any.js";
import noExternalNonNull from "./eslint-rules/no-external-non-null.js";

export default [
  { ignores: ["node_modules/**", ".next/**", "out/**", "coverage/**", "playwright-report/**", "test-results/**", ".agents/**", "infra/**", "next-env.d.ts"] },
  {
    files: ["**/*.{ts,tsx,js,mjs}"],
    languageOptions: { parser: tsParser },
    plugins: { ap: { rules: { "no-process-env": noProcessEnv, "no-raw-date": noRawDate, "no-raw-hex": noRawHex, "no-unexplained-any": noUnexplainedAny, "no-external-non-null": noExternalNonNull } } },
    rules: { "ap/no-process-env": "error", "ap/no-raw-date": "error", "ap/no-raw-hex": "error", "ap/no-unexplained-any": "error", "ap/no-external-non-null": "error" },
  },
  {
    // Tests may read FAST_CHECK_SEED and wall-clock time (timing assertions, replaying a seed); the rules guard product code.
    files: ["tests/**"],
    rules: { "ap/no-process-env": "off", "ap/no-raw-date": "off" },
  },
  {
    // The Playwright config reads CI and E2E_PORT; it is test tooling, not product code.
    files: ["playwright.config.ts", "playwright.video.config.ts"],
    rules: { "ap/no-process-env": "off" },
  },
];
