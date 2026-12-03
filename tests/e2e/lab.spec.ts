// The Kiro Lab (CR-01 tasks 42.1 and 42.2): CR1-R45.1 to CR1-R45.4, CR1-R25.1, CR1-R56.9, AC-R19, AC-R22, page spec D6.
// WRITTEN, NOT RUN YET: the lead runs it at the phase G gate.
//   Signed out, /lab shows every section with the counts the repository files hold and links to those files on GitHub.
//   "Run the Kiro power prompt" shows the JSON answer, in which the withdrawn person is only { "status": "withdrawn" } and
//   no name, email or phone of hers appears. The phone-frame Expo preview works on local state only. No horizontal scroll at
//   320 px, and axe passes in every theme.
//   The page itself reads no store (tests/unit/lab.test.ts walks its imports), so it renders with the database stopped; here
//   a refused run is simulated by answering the run route with 503, and the page stays whole.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, expectNoAxeViolationsInAllThemes, expectNoHorizontalScroll, test } from "./fixtures.ts";

// Playwright runs from the repository root (playwright.config.ts).
const ROOT = process.cwd();
const read = (p: string): string => readFileSync(join(ROOT, p), "utf8");
const REPO = "https://github.com/swaasthsewa/ActionPotential/blob/main/";
const RUN = "/api/lab/mcp-run";

/** The counts the files hold, worked out here line by line (src/views/lab.ts does the same with its own parser). */
function specCounts(dir: string): { requirements: number; tasks: number; tasksDone: number } {
  const req = read(`${dir}/requirements.md`).split("\n");
  // CR-02 names its tasks by wave and zone (- [ ] W2-K4), the earlier specs by number (- [ ] 12.).
  const tasks = read(`${dir}/tasks.md`).split("\n").filter((l) => /^- \[[ x]\] (\d+\.|W\d-[A-Z]?\d+) /.test(l));
  return { requirements: req.filter((l) => l.startsWith("### Requirement ")).length, tasks: tasks.length, tasksDone: tasks.filter((l) => l.startsWith("- [x]")).length };
}
const fmt = (n: number): string => n.toLocaleString("en-IN");

async function openLab(page: Page): Promise<void> {
  await page.goto("/lab");
  await expect(page.getByRole("heading", { level: 1, name: "How Kiro built ActionPotential, and what its MCP server sees" })).toBeVisible();
}

test.describe("/lab signed out", () => {
  test("every section is there, with the counts of the files and links to them on GitHub", async ({ page }) => {
    await openLab(page);
    await expect(page.getByText("Kiro Lab", { exact: true }).first()).toBeVisible();
    for (const name of [
      "What the Kiro power receives through MCP, with personal data removed",
      "Three specs, each written as requirements, then design, then tasks",
      /steering files Kiro reads while it works$/,
      /^Hooks H1 to H10/,
      "The servers Kiro uses to build, and the one the App gives Kiro",
      /^The action-potential power/,
      /custom agents, each with its own tools and steering$/,
      /build log entries$/,
    ]) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    }

    for (const [key, dir] of [
      ["original", ".kiro/specs/action-potential"],
      ["cr-01", ".kiro/specs/action-potential-cr-01"],
      ["cr-02", ".kiro/specs/action-potential-cr-02"],
    ] as const) {
      const c = specCounts(dir);
      const card = page.locator(`[data-spec="${key}"]`);
      await expect(card.locator('[data-count="requirements"]')).toHaveText(fmt(c.requirements));
      await expect(card.locator('[data-count="tasks"]')).toHaveText(`${fmt(c.tasksDone)} of ${fmt(c.tasks)}`);
      for (const f of ["requirements.md", "design.md", "tasks.md"]) await expect(card.getByRole("link", { name: f })).toHaveAttribute("href", `${REPO}${dir}/${f}`);
    }

    const steering = readdirSync(join(ROOT, ".kiro/steering")).filter((f) => f.endsWith(".md"));
    await expect(page.locator("[data-steering]")).toHaveCount(steering.length);
    for (const f of steering) await expect(page.getByRole("link", { name: f, exact: true })).toHaveAttribute("href", `${REPO}.kiro/steering/${f}`);

    const hooks = page.locator("tr[data-hook]");
    await expect(hooks).toHaveCount(10);
    for (let i = 1; i <= 10; i++) await expect(page.locator(`tr[data-hook="H${i}"]`).getByRole("link").first()).toHaveAttribute("href", new RegExp(`^${REPO}\\.kiro/hooks/h${i}-`));
    await expect(page.locator('tr[data-hook="H7"]')).toContainText("PreToolUse");

    const servers = Object.keys((JSON.parse(read(".kiro/settings/mcp.json")) as { mcpServers: Record<string, unknown> }).mcpServers);
    for (const s of servers) await expect(page.locator(`tr[data-server="${s}"]`)).toBeVisible();
    for (const t of ["today", "search_people", "get_timeline", "import_status", "explain_consent", "revival_candidates", "draft_follow_up", "verify_ledger"]) {
      await expect(page.locator(`[data-tool="${t}"]`)).toBeVisible();
    }
    await expect(page.locator("[data-skill]")).toHaveCount(readdirSync(join(ROOT, "power/skills")).length);
    await expect(page.locator("[data-agent]")).toHaveCount(readdirSync(join(ROOT, ".kiro/agents")).filter((f) => f.endsWith(".md")).length);

    const log = read("docs/build-log.md").split("\n");
    const entries = log.slice(log.indexOf("## Entries") + 1).filter((l) => l.startsWith("## ") || l.startsWith("### ")).length;
    await expect(page.locator('[data-count="build-log"]')).toHaveText(fmt(entries));
    await expect(page.getByRole("link", { name: "Build log in the App" })).toHaveAttribute("href", "/docs/build-log");
    await expect(page.getByRole("link", { name: "How Kiro built ActionPotential (docs page)" })).toHaveAttribute("href", "/docs/kiro-usage");
  });

  test("the docs page renders at /docs/kiro-usage", async ({ page }) => {
    await page.goto("/docs/kiro-usage");
    await expect(page.getByRole("heading", { level: 1, name: "How Kiro built ActionPotential" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Hooks H1 to H10" })).toBeVisible();
  });

  test("Run the Kiro power prompt shows the JSON answer, with the withdrawn person only as { status: withdrawn }", async ({ page }) => {
    test.setTimeout(120_000);
    await openLab(page);
    const card = page.locator("#privacy-check");
    await expect(card.getByText("Kiro integration and privacy check")).toBeVisible();
    await expect(card.locator(".klab-prompt")).toHaveText("“Using ActionPotential, tell me who from yesterday's expo I should follow up with first.”");
    await expect(card.getByText("The withdrawn person appears only as { status: withdrawn }: no name, phone or email reaches the power.")).toBeVisible();
    const pre = card.getByTestId("klab-json");
    await expect(pre).toHaveText("Run the prompt to see the real answer");

    const answered = page.waitForResponse((r) => r.url().endsWith(RUN) && r.request().method() === "POST");
    await card.getByRole("button", { name: "Run the Kiro power prompt" }).click();
    const res = await answered;
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { calls: { tool: string; args: Record<string, unknown>; result: Record<string, unknown> }[]; tokens: { input: number; output: number }; injectionFindings: unknown[] };
    expect(body.calls.map((c) => c.tool)).toEqual(["today", "search_people", "search_people"]);
    expect(body.calls[2]?.result).toEqual({ hits: [{ status: "withdrawn" }] });
    expect(Number(body.calls[0]?.result.followUpsDue)).toBeGreaterThan(0);
    expect(body.tokens).toMatchObject({ input: 0, output: 0 });
    expect(body.injectionFindings).toHaveLength(3);

    await expect(pre).toContainText('"tool": "today"');
    await expect(pre).toContainText('"tool": "search_people"');
    await expect(pre).toContainText('"status": "withdrawn"');
    await expect(pre).toContainText('"injectionFindings"');
    await expect(pre).toContainText('"tokens"');
    const text = await pre.innerText();
    for (const t of ["Ananya", "Rao", "ananya.rao@lotus-trust.example.com", "99999 01050"]) expect(text, `no ${t}`).not.toContain(t);
    await expect(card.getByRole("status")).toContainText("1 withdrawn person returned as status only");

    // A second run reuses the sandbox and gives the same withdrawn shape.
    const again = page.waitForResponse((r) => r.url().endsWith(RUN));
    await card.getByRole("button", { name: "Run the Kiro power prompt" }).click();
    expect(((await (await again).json()) as typeof body).calls[2]?.result).toEqual({ hits: [{ status: "withdrawn" }] });
  });

  test("a run that cannot reach the database is refused with a reason, and the page stays whole", async ({ page }) => {
    await page.route(`**${RUN}`, (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, reason: "The privacy check could not run right now. Nothing was changed. Try again in a moment." }) }));
    await openLab(page);
    await page.getByRole("button", { name: "Run the Kiro power prompt" }).click();
    await expect(page.locator("main").getByRole("alert")).toHaveText("The privacy check could not run right now. Nothing was changed. Try again in a moment.");
    await expect(page.getByTestId("klab-json")).toHaveText("Run the prompt to see the real answer");
    await expect(page.locator("tr[data-hook]")).toHaveCount(10);
  });

  test("the phone-frame Expo preview runs on sample data and local state only", async ({ page }) => {
    const requests: string[] = [];
    await openLab(page);
    page.on("request", (r) => requests.push(r.url()));
    await expect(page.getByText("Preview with sample data", { exact: true })).toBeVisible();
    const phone = page.getByRole("group", { name: /^Expo Mode preview in a phone frame/ });
    await expect(phone).toBeVisible();
    await expect(phone.locator(".klab-notch")).toHaveCount(1);
    await expect(phone).toContainText("Expo Mode · Delhi Stationery Expo");
    await expect(phone.getByRole("button", { name: "Card photo" })).toHaveAttribute("aria-pressed", "true");
    await expect(phone.getByRole("button", { name: "Badge QR" })).toBeDisabled();
    await expect(phone.getByRole("button", { name: "Voice note" })).toBeDisabled();
    await expect(phone.getByText("This preview shows Card photo only. Badge QR and Voice note work in Expo Mode on a phone.")).toBeVisible();
    const items = phone.locator(".klab-queue-item");
    const before = await items.count();
    expect(before).toBeGreaterThanOrEqual(3);
    await expect(phone.getByText("Synced once").first()).toBeVisible();

    await phone.getByRole("button", { name: /^Online\./ }).click();
    await expect(phone.getByRole("button", { name: /^Offline: saving on this phone\./ })).toBeVisible();
    await phone.getByRole("button", { name: "Warm" }).click();
    await expect(phone.getByRole("button", { name: "Warm" })).toHaveAttribute("aria-pressed", "true");
    await phone.getByLabel("Step 3: optional quick note").fill("Wants the price list");
    await phone.getByRole("button", { name: "Capture", exact: true }).click();
    await expect(phone.getByRole("status")).toHaveText("Saved offline on this phone");
    await expect(items).toHaveCount(before + 1);
    await expect(items.first()).toContainText("Card photo · Warm");
    await expect(items.first()).toContainText("Wants the price list");
    await expect(items.first()).toContainText("Queued offline");
    await phone.getByRole("button", { name: "Sync now" }).click();
    await expect(phone.getByRole("status")).toHaveText("Switch to online first to sync queued captures");

    await phone.getByRole("button", { name: /^Offline: saving on this phone\./ }).click();
    await expect(phone.getByRole("status")).toHaveText("Back online. Queued captures synced once");
    await expect(items.first()).toContainText("Synced once");
    expect(requests, "the preview makes no request").toEqual([]);
  });
});

test.describe("/lab at 320 px and in every theme", () => {
  test.use({ viewport: { width: 320, height: 800 } });

  test("no horizontal scroll at 320 px, before and after a run, and axe passes in every theme", async ({ page }) => {
    test.setTimeout(150_000);
    await openLab(page);
    await expectNoHorizontalScroll(page);
    const answered = page.waitForResponse((r) => r.url().endsWith(RUN));
    await page.getByRole("button", { name: "Run the Kiro power prompt" }).click();
    expect((await answered).status()).toBe(200);
    await expect(page.getByTestId("klab-json")).toContainText('"status": "withdrawn"');
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);
  });
});

test.describe("/lab at desktop width", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("axe passes in every theme with the answer shown", async ({ page }) => {
    test.setTimeout(150_000);
    await openLab(page);
    const answered = page.waitForResponse((r) => r.url().endsWith(RUN));
    await page.getByRole("button", { name: "Run the Kiro power prompt" }).click();
    expect((await answered).status()).toBe(200);
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolationsInAllThemes(page);
  });
});
