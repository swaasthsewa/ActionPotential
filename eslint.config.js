import tsParser from "@typescript-eslint/parser";
import noProcessEnv from "./eslint-rules/no-process-env.js";
import noRawDate from "./eslint-rules/no-raw-date.js";
import noRawHex from "./eslint-rules/no-raw-hex.js";

export default [
  {
    files: ["**/*.{ts,tsx,js,mjs}"],
    languageOptions: { parser: tsParser },
    plugins: { ap: { rules: { "no-process-env": noProcessEnv, "no-raw-date": noRawDate, "no-raw-hex": noRawHex } } },
    rules: { "ap/no-process-env": "error", "ap/no-raw-date": "error", "ap/no-raw-hex": "error" },
  },
];
