// Records the product shots of the submission video (docs/video/README.md) from a running site, one clip per shot, at
// 1920 x 1080 (the Expo shot at a phone size). Not part of the test suites: `npm test` and `playwright.config.ts` never load
// tests/video. Usage:
//   E2E_BASE_URL=https://actionpotential.axontrigger.com npx playwright test --config playwright.video.config.ts
// Clips land in video-out/shots/<shot>.webm (not committed). Each shot runs in a fresh demo copy, slowed down so a viewer can
// follow, with a visible pointer.
import { defineConfig } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL?.replace(/\/+$/, "") ?? "http://localhost:3000";

export default defineConfig({
  testDir: "tests/video",
  testMatch: "**/*.shot.ts",
  outputDir: "video-out/raw",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  reporter: [["line"]],
  use: { baseURL, browserName: "chromium", deviceScaleFactor: 1, launchOptions: { slowMo: 120 }, trace: "off" },
  projects: [
    {
      name: "desktop",
      testMatch: "shots.shot.ts",
      use: { viewport: { width: 1920, height: 1080 }, video: { mode: "on", size: { width: 1920, height: 1080 } } },
    },
    {
      name: "phone",
      testMatch: "phone.shot.ts",
      use: { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true, video: { mode: "on", size: { width: 412, height: 915 } } },
    },
    {
      // The screenshot book (docs/manual): each journey opens a browser per person and records its own videos (tests/video/book.ts).
      name: "journeys",
      testMatch: "journeys.shot.ts",
      timeout: 420_000,
      use: { video: "off", actionTimeout: 20_000, navigationTimeout: 45_000 },
    },
  ],
});
