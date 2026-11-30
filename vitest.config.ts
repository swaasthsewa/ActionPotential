import { defineConfig } from "vitest/config";

// tests/unit uses node:test and tests/e2e uses Playwright; vitest collects only tests/property.
export default defineConfig({
  test: { include: ["tests/property/**/*.test.ts"], exclude: ["tests/unit/**", "tests/e2e/**", "node_modules/**"] },
});
