// Playwright config (browser tests). Specs live in tests/e2e and are outside the unit glob (tests/unit/*.test.ts).
// The app is served by `next start`, so run `npm run build` first. CI builds, migrates Postgres and sets the environment
// (see the e2e job in .github/workflows/ci.yml and docs/decisions.md). Run one viewport with --project=<name>.
import { defineConfig } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 3000);
// E2E_BASE_URL runs the suite against a deployed site (task 30.2), for example https://actionpotential.axontrigger.com; then no local
// server or Worker is started. Without it, the app and the Worker are started on localhost.
const remote = process.env.E2E_BASE_URL?.replace(/\/+$/, "");
const baseURL = remote ?? `http://localhost:${port}`;

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "desktop-1440", use: { browserName: "chromium", viewport: { width: 1440, height: 900 } } },
    { name: "mobile-360", use: { browserName: "chromium", viewport: { width: 360, height: 740 }, hasTouch: true } },
    { name: "narrow-320", use: { browserName: "chromium", viewport: { width: 320, height: 640 }, hasTouch: true } },
  ],
  webServer: remote ? undefined : [
    {
      command: `npm run start -- --port ${port}`,
      url: `${baseURL}/api/health`,
      // Playwright sets NODE_ENV to test for its own process; the app must run as production.
      env: { NODE_ENV: "production" },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      // The Worker runs the import pipeline (tasks 18.3, 19.3). Development mode keeps Simulator storage, which production refuses.
      command: "npm run start:worker",
      wait: { stdout: /worker started/ },
      env: { NODE_ENV: "development" },
      timeout: 60_000,
    },
    {
      // CR-02 W3-L2: the Scheduler is its own process (ticks, the session purge, its heartbeat), as in production.
      command: "npm run start:scheduler",
      wait: { stdout: /scheduler started/ },
      env: { NODE_ENV: "development" },
      timeout: 60_000,
    },
  ],
});
