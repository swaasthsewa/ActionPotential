// The Kiro Lab facts and page wiring (CR-01 task 42.1): CR1-R45.1, CR1-R45.4, CR1-R25.1, CR1-R56.9, AC-R22; CR-02 W2-Z1
// (CR2-R33.1): /lab lists the CR-02 spec too.
// src/views/lab.ts reads the repository files; these tests count the same files another way and expect the same numbers, so
// /lab never shows a count the files do not hold. They also check that every link is a GitHub URL of a file that exists, that
// docs/kiro-usage.md states the same counts, that the page's module graph reaches no store or database code (it renders with
// Postgres stopped), that the Expo preview is built from Sample_Data without personal details, and the edge guard rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  BUILD_SERVER_DOES,
  HOOK_DOES,
  REPO_URL,
  STEERING_DOES,
  countBuildLogEntries,
  countTasks,
  expoPreviewData,
  specsHeading,
  frontMatter,
  labExpoPreview,
  labFacts,
  loadLabFacts,
  type LabFiles,
} from "../../src/views/lab.ts";
import { TOOL_NAMES } from "../../mcp/server.ts";
import { DOC_PAGES } from "../../src/views/docs.ts";
import { createEdgeGuard, needsSession, OPEN_LIMITED_ROUTES } from "../../src/platform/security/edge-guard.ts";
import { LAB_MCP_RUN_PER_MINUTE, LAB_RUN_PATH } from "../../src/views/lab-mcp.ts";
import { JUDGE_TOUR_STEPS, currentStep } from "../../src/platform/judge-tour.ts";
import { SHOWCASE_PATHS } from "../../components/showcase-nav.ts";
import sample from "../../generated/sample-data.json" with { type: "json" };
import type { SampleData } from "../../src/views/sample-data.ts";
import { rel } from "./posix-path.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const read = (p: string): string => readFileSync(join(ROOT, p), "utf8");
const facts = loadLabFacts(ROOT);

/** Counted line by line, without the regular expressions of src/views/lab.ts. */
function lineCounts(p: string): { headings: number; level2: number } {
  const lines = read(p).split("\n");
  return { headings: lines.filter((l) => l.startsWith("### Requirement ")).length, level2: lines.filter((l) => l.startsWith("## ")).length };
}

function distinctIds(p: string, prefix: string, bold: boolean): number {
  const ids = new Set<string>();
  for (const word of read(p).split(/[\s,;()]+/)) {
    const w = bold ? (word.startsWith("**") && word.endsWith("**") ? word.slice(2, -2) : "") : word.replace(/[^A-Za-z0-9.-]/g, "");
    if (w.startsWith(prefix) && /\d/.test(w.slice(prefix.length, prefix.length + 1))) ids.add(bold ? w : w.replace(/\.$/, ""));
  }
  return ids.size;
}

function taskLines(p: string): { top: number; topDone: number; sub: number; subDone: number } {
  let top = 0, topDone = 0, sub = 0, subDone = 0;
  for (const l of read(p).split("\n")) {
    const t = l.trimStart();
    if (!t.startsWith("- [ ] ") && !t.startsWith("- [x] ")) continue;
    const rest = t.slice(6);
    const head = rest.split(" ")[0] ?? "";
    const done = t.startsWith("- [x]");
    // CR-02 names its tasks by wave and zone (W0-01, W2-K4), with no trailing dot.
    if (l === t && (/^\d+\.$/.test(head) || /^W\d-[A-Z]?\d+$/.test(head))) {
      top++;
      if (done) topDone++;
    } else if (l !== t && (/^\d+\.\d+$/.test(head) || /^W\d-[A-Z]?\d+\.\d+$/.test(head))) {
      sub++;
      if (done) subDone++;
    }
  }
  return { top, topDone, sub, subDone };
}

test("the spec counts match the spec files (CR1-R45.1)", () => {
  const [original, cr, cr2] = facts.specs;
  assert.ok(original && cr && cr2);
  assert.deepEqual(facts.specs.map((s) => s.key), ["original", "cr-01", "cr-02"]);
  for (const [s, dir, reqPrefix, propPrefix] of [
    [original, ".kiro/specs/action-potential", "AC-R", "AC-P"],
    [cr, ".kiro/specs/action-potential-cr-01", "CR1-R", "CR1-P"],
    [cr2, ".kiro/specs/action-potential-cr-02", "CR2-R", "CR2-P"],
  ] as const) {
    assert.deepEqual(s.missing, [], s.key);
    assert.equal(s.requirements, lineCounts(`${dir}/requirements.md`).headings, `${s.key} requirements`);
    assert.equal(s.criteria, distinctIds(`${dir}/requirements.md`, reqPrefix, true), `${s.key} acceptance criteria`);
    assert.equal(s.designSections, lineCounts(`${dir}/design.md`).level2, `${s.key} design sections`);
    assert.equal(s.properties, propPrefix === "AC-P" ? read(`${dir}/design.md`).split("\n").filter((l) => /^### Property \d/.test(l)).length : read(`${dir}/requirements.md`).split("\n").filter((l) => l.startsWith(`| ${propPrefix}`)).length, `${s.key} properties`);
    const t = taskLines(`${dir}/tasks.md`);
    assert.deepEqual([s.tasks, s.tasksDone, s.subTasks, s.subTasksDone], [t.top, t.topDone, t.sub, t.subDone], `${s.key} tasks`);
    // CR-02's tasks have no sub-tasks.
    assert.ok(s.requirements > 0 && s.criteria > s.requirements && s.tasks > 0 && (s.key === "cr-02" || s.subTasks > 0), s.key);
    assert.ok(s.tasksDone <= s.tasks && s.subTasksDone <= s.subTasks, s.key);
  }
  assert.equal(original.properties, 15, "AC-P1 to AC-P14, with AC-P8 split into AC-P8a and AC-P8b");
  assert.equal(cr.properties, 12, "CR1-P1 to CR1-P12");
  assert.equal(cr2.properties, 13, "CR2-P1 to CR2-P13");
  assert.equal(cr2.subTasks, 0);
  assert.equal(original.workflow, "requirements-first", "from .config.kiro");
});

test("steering, hooks, MCP servers, tools, power, agents and the build log match their files", () => {
  const steering = readdirSync(join(ROOT, ".kiro/steering")).filter((f) => f.endsWith(".md")).sort();
  assert.deepEqual(facts.steering.map((s) => s.file).sort(), steering);
  for (const s of facts.steering) {
    assert.ok(STEERING_DOES[s.file], `${s.file} has a sentence on /lab`);
    assert.equal(s.inclusion, String(frontMatter(read(`.kiro/steering/${s.file}`)).inclusion), s.file);
    assert.ok(s.title.length > 0 && !s.title.includes("`"), s.file);
  }
  assert.deepEqual(Object.keys(STEERING_DOES).sort(), steering, "no sentence for a file that is gone");

  const hookFiles = readdirSync(join(ROOT, ".kiro/hooks")).filter((f) => f.endsWith(".json"));
  assert.deepEqual(facts.hooks.map((h) => h.id), Array.from({ length: 10 }, (_, i) => `H${i + 1}`), "H1 to H10, in order");
  assert.equal(facts.hooks.length, hookFiles.length);
  for (const h of facts.hooks) {
    const file = JSON.parse(read(`.kiro/hooks/${h.link.label}`)) as { hooks: { name: string; trigger: string; action: { command: string } }[] };
    assert.equal(h.name, file.hooks[0]?.name);
    assert.equal(h.trigger, file.hooks[0]?.trigger);
    assert.equal(h.command, file.hooks[0]?.action.command);
    assert.ok(h.script && existsSync(join(ROOT, h.script.path)), `${h.id} runs a script that exists`);
    assert.ok(HOOK_DOES[h.id], `${h.id} has a sentence`);
  }

  const mcp = JSON.parse(read(".kiro/settings/mcp.json")) as { mcpServers: Record<string, unknown> };
  assert.deepEqual(facts.buildServers.map((s) => s.name), Object.keys(mcp.mcpServers));
  for (const s of facts.buildServers) assert.ok(BUILD_SERVER_DOES[s.name], `${s.name} has a sentence`);
  const fetchServer = facts.buildServers.find((s) => s.name === "fetch");
  assert.ok(fetchServer && fetchServer.allowedHosts.includes("kiro.dev") && fetchServer.allowedHosts.every((h) => !h.startsWith("-")));
  assert.ok(!JSON.stringify(facts.buildServers).match(/ghp_|sk-|postgres:\/\//), "names of variables only, never values");

  assert.deepEqual(facts.tools.map((t) => t.name), [...TOOL_NAMES]);

  const plugin = JSON.parse(read("power/plugin.json")) as { name: string; version: string };
  assert.deepEqual([facts.power.name, facts.power.version], [plugin.name, plugin.version]);
  assert.deepEqual(facts.power.skills.map((s) => s.name).sort(), readdirSync(join(ROOT, "power/skills")).sort());
  assert.ok(facts.power.servers.some((s) => s.command.includes("mcp/main.ts")), "the power starts the App's MCP server");

  assert.deepEqual(facts.agents.map((a) => a.name).sort(), readdirSync(join(ROOT, ".kiro/agents")).map((f) => f.replace(/\.md$/, "")).sort());
  assert.deepEqual(facts.agents.find((a) => a.name === "compliance-reviewer")?.resources, ["compliance.md"]);

  // The build log, counted from its headings another way: every ## or ### line after "## Entries", none inside the template.
  const lines = read("docs/build-log.md").split("\n");
  const from = lines.indexOf("## Entries");
  assert.ok(from > 0);
  assert.equal(facts.buildLog.entries, lines.slice(from + 1).filter((l) => l.startsWith("## ") || l.startsWith("### ")).length);
});

test("every link on /lab opens a file of this repository on GitHub", () => {
  const links = [
    ...facts.specs.flatMap((s) => s.files),
    ...facts.steering.map((s) => s.link),
    ...facts.hooks.flatMap((h) => [h.link, ...(h.script ? [h.script] : [])]),
    facts.mcpConfig,
    ...facts.serverFiles,
    ...facts.power.files,
    ...facts.power.skills.map((s) => s.link),
    ...facts.agents.map((a) => a.link),
    facts.buildLog.link,
    facts.usageDoc.link,
  ];
  assert.ok(links.length >= 40, `${links.length} links`);
  for (const l of links) {
    assert.equal(l.href, `${REPO_URL}/blob/main/${l.path}`, l.path);
    assert.ok(existsSync(join(ROOT, l.path)), `${l.path} exists`);
  }
  for (const s of facts.specs) assert.ok(s.dirHref.startsWith(`${REPO_URL}/tree/main/.kiro/specs/`) && existsSync(join(ROOT, s.dir)));
  assert.equal(facts.usageDoc.docsHref, "/docs/kiro-usage");
  assert.ok(DOC_PAGES.some((p) => p.slug === "kiro-usage" && p.file === "kiro-usage.md"), "the docs page is on the /docs allow-list");
});

test("a file that is not there is reported as missing and counted as 0, never guessed", () => {
  const none: LabFiles = { read: () => null, list: () => null };
  const f = labFacts(none);
  assert.deepEqual(f.specs.map((s) => [s.requirements, s.criteria, s.tasks, s.missing.length]), [
    [0, 0, 0, 3],
    [0, 0, 0, 3],
    [0, 0, 0, 3],
  ]);
  assert.deepEqual([f.steering, f.hooks, f.buildServers, f.agents, f.power.skills, f.power.files], [[], [], [], [], [], []]);
  assert.equal(f.buildLog.entries, 0);
  assert.equal(f.tools.length, TOOL_NAMES.length, "the tools come from the server code itself");
});

test("front matter, task lines and build-log entries are read as Kiro writes them", () => {
  assert.deepEqual(frontMatter('---\ninclusion: fileMatch\nfileMatchPattern: ["a/**", "b/**"]\n---\n# T'), { inclusion: "fileMatch", fileMatchPattern: ["a/**", "b/**"] });
  assert.deepEqual(frontMatter("---\nname: x\ntools: [\"read\"]\nresources:\n  - file://.kiro/steering/a.md\n  - file://b.md\n---\n"), { name: "x", tools: ["read"], resources: ["file://.kiro/steering/a.md", "file://b.md"] });
  assert.deepEqual(frontMatter("# no front matter"), {});
  assert.deepEqual(countTasks("- [x] 1. A\n  - [x] 1.1 B\n  - [ ] 1.2 C\n- [ ] 2. D\n    - [x] 2.1 E\n- [ ] not a task\n"), { tasks: 2, tasksDone: 1, subTasks: 3, subTasksDone: 2 });
  const waves = "- [x] W0-01 Baseline\n- [ ] W2-K4 Time travel\n- [x] W2-Z1 Wire\n  - [x] W2-K4.1 Part\n- [ ] 3. numbered\n- [ ] W2 no id\n";
  assert.deepEqual(countTasks(waves, "wave"), { tasks: 3, tasksDone: 2, subTasks: 1, subTasksDone: 1 });
  assert.deepEqual(countTasks(waves), { tasks: 1, tasksDone: 0, subTasks: 0, subTasksDone: 0 }, "numbered ids only by default");
  assert.equal(specsHeading(3), "Three specs, each written as requirements, then design, then tasks");
  assert.equal(specsHeading(1), "One spec, each written as requirements, then design, then tasks");
  const log = "# Build log\n## Entry template\n```\n### <date> | Task\n```\n## Entries\n### one\n## two\n```\n## not an entry\n```\n### three\n";
  assert.equal(countBuildLogEntries(log), 3);
});

test("docs/kiro-usage.md states the same spec counts as the files, and names every hook, steering file and agent", () => {
  const doc = read("docs/kiro-usage.md");
  for (const s of facts.specs) {
    const row = doc.split("\n").find((l) => l.startsWith("|") && l.includes(s.dir));
    assert.ok(row, `${s.key} row`);
    const cells = row.split("|").map((c) => c.trim());
    assert.equal(cells[2], String(s.requirements), `${s.key} requirements`);
    assert.ok(cells[3]?.startsWith(`${s.criteria} `), `${s.key} criteria`);
    assert.ok(cells[4]?.startsWith(`${s.properties} `), `${s.key} properties`);
    assert.equal(cells[5], String(s.tasks), `${s.key} tasks`);
    assert.equal(cells[6], String(s.subTasks), `${s.key} sub-tasks`);
  }
  for (const h of facts.hooks) assert.ok(doc.includes(`[${h.name}](${h.link.href})`), h.id);
  for (const s of facts.steering) assert.ok(doc.includes(s.link.href), s.file);
  for (const a of facts.agents) assert.ok(doc.includes(a.link.href), a.name);
  for (const s of facts.buildServers) assert.ok(doc.includes(`| \`${s.name}\` |`), s.name);
  for (const t of TOOL_NAMES) assert.ok(doc.includes(`| \`${t}\` |`), t);
});

test("the Expo preview comes from Sample_Data's booth cards and carries no name, email or phone (CR1-R45.4)", () => {
  const data = labExpoPreview();
  const s = sample as SampleData;
  assert.equal(data.eventName, "Delhi Stationery Expo");
  const cards = s.sources.filter((x) => x.kind === "card" && x.label.endsWith(", Delhi Stationery Expo"));
  assert.deepEqual(data.items.map((i) => i.id), cards.map((c) => c.id));
  assert.ok(data.items.length >= 3);
  assert.ok(data.items.some((i) => i.tag === "hot") && data.items.some((i) => i.tag === "warm"));
  assert.ok(data.items.every((i) => i.mode === "Card photo" && i.note.length > 0));
  const text = JSON.stringify(data);
  for (const p of s.people) assert.ok(!text.includes(p.name), `no name: ${p.name}`);
  assert.ok(!/@|\+91/.test(text), "no email or phone");
  assert.deepEqual(expoPreviewData({ builtAt: s.builtAt, sources: [] }).items, []);
});

/** Value imports of a file (type-only ones are skipped), as in tests/unit/showcase-imports.test.ts. */
function valueImports(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/^\s*(import|export)\s+(?!type\b)([^'";]*?)\s*from\s*["']([^"']+)["']/gm)) {
    const braces = /^\{([^}]*)\}$/.exec((m[2] ?? "").trim());
    if (braces && (braces[1] ?? "").split(",").every((p) => p.trim() === "" || p.trim().startsWith("type "))) continue;
    out.push(m[3] ?? "");
  }
  for (const m of source.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) out.push(m[1] ?? "");
  return out;
}

test("/lab reaches no store, no database driver and no Web wiring, so it renders with Postgres stopped", () => {
  const FORBIDDEN = [/^pg$/, /-store\.ts$/, /\/web-data\.ts$/, /\/auth-server\.ts$/, /\/pg-client\.ts$/, /\/pg-tx\.ts$/, /\/pg-adapters\.ts$/, /\/live-gateway\.ts$/, /^next\/headers$/];
  const seen = new Set<string>();
  const bad: string[] = [];
  const walk = (file: string, chain: string[]) => {
    if (seen.has(file)) return;
    seen.add(file);
    const here = [...chain, rel(ROOT, file)];
    for (const spec of valueImports(readFileSync(file, "utf8"))) {
      if (FORBIDDEN.some((r) => r.test(spec))) {
        bad.push([...here, spec].join(" -> "));
        continue;
      }
      if (!spec.startsWith(".")) continue;
      const target = resolve(dirname(file), spec);
      if (/\.(ts|tsx)$/.test(target) && existsSync(target)) walk(target, here);
    }
  };
  walk(join(ROOT, "app/lab/page.tsx"), []);
  assert.deepEqual(bad, []);
  assert.ok(seen.has(join(ROOT, "components/lab/expo-preview.tsx")) && seen.has(join(ROOT, "components/lab/mcp-run.tsx")));
  assert.ok(![...seen].some((f) => f.endsWith("components/expo-capture.tsx")), "the preview never imports the real Expo island");
});

test("the islands are client components that insert no HTML and use no inline style", () => {
  for (const f of ["components/lab/expo-preview.tsx", "components/lab/mcp-run.tsx", "app/lab/page.tsx"]) {
    const src = read(f);
    assert.ok(!/dangerouslySetInnerHTML|innerHTML|style=\{/.test(src), f);
  }
  assert.match(read("components/lab/expo-preview.tsx"), /^"use client";/);
  assert.match(read("components/lab/mcp-run.tsx"), /^"use client";/);
  assert.ok(!/fetch\(|XMLHttpRequest|indexedDB|navigator\./.test(read("components/lab/expo-preview.tsx")), "the preview makes no request and touches no storage");
  assert.match(read("components/lab/expo-preview.tsx"), /Preview with sample data/);
  assert.match(read("app/lab/page.tsx"), /Preview with sample data/);
});

test("/lab and its privacy check are public; the check is limited to 30 a minute per address (CR1-R25.1, CR1-R56.9)", () => {
  assert.ok(SHOWCASE_PATHS.includes("/lab"));
  assert.equal(needsSession("/lab"), false);
  assert.equal(needsSession(LAB_RUN_PATH), false);
  for (const p of ["/labs", "/api/lab", "/api/lab/mcp-run-all"]) assert.equal(needsSession(p), true, p);
  assert.equal(OPEN_LIMITED_ROUTES[LAB_RUN_PATH], LAB_MCP_RUN_PER_MINUTE);
  assert.equal(LAB_MCP_RUN_PER_MINUTE, 30);
  let t = 0;
  const g = createEdgeGuard({ now: () => t, windowMs: 60_000 });
  for (let i = 0; i < 30; i++) assert.equal(g({ path: LAB_RUN_PATH, forwardedFor: "9.9.9.9" }).allowed, true, `run ${i + 1}`);
  const over = g({ path: LAB_RUN_PATH, forwardedFor: "9.9.9.9" });
  assert.deepEqual([over.allowed, over.status], [false, 429]);
  assert.equal(g({ path: LAB_RUN_PATH, forwardedFor: "8.8.8.8" }).allowed, true, "another address has its own bucket");
  assert.equal(g({ path: LAB_RUN_PATH }).status, 400, "no shared bucket without an address");
  for (let i = 0; i < 40; i++) assert.equal(g({ path: "/lab", forwardedFor: "9.9.9.9" }).allowed, true, "the page itself is not limited");
  t = 60_000;
  assert.equal(g({ path: LAB_RUN_PATH, forwardedFor: "9.9.9.9" }).allowed, true, "the window resets");
});

// W5-05 (CR2-R33.2): step 9's link now opens Expo Mode in the visitor's copy (it used to open /lab), and its words still name
// the MCP redaction on Kiro Lab, so /lab is still counted as step 9.
test("Judge tour step 9 opens Expo Mode and names the MCP redaction on Kiro Lab, and /lab is still step 9", () => {
  const step = JUDGE_TOUR_STEPS.find((s) => s.n === 9);
  assert.deepEqual([step?.next, step?.publicHref, step?.where], ["expo", null, "Expo Mode"]);
  assert.match(step?.text ?? "", /MCP privacy redaction on Kiro Lab$/);
  assert.equal(currentStep({ pathname: "/lab" }, "visitor"), 9);
  assert.equal(currentStep({ pathname: "/lab", hash: "#privacy-check" }, "copy"), 9);
  assert.match(read("app/lab/page.tsx"), /id="privacy-check"/);
});

test("the image keeps the Kiro files /lab reads (.dockerignore re-includes them after excluding .kiro)", () => {
  const lines = read(".dockerignore").split("\n").map((l) => l.trim());
  const at = lines.indexOf(".kiro");
  assert.ok(at >= 0, ".kiro is excluded as a whole");
  for (const p of ["!.kiro/specs", "!.kiro/steering", "!.kiro/hooks", "!.kiro/agents", "!.kiro/settings/mcp.json"]) assert.ok(lines.indexOf(p) > at, p);
  for (const p of ["power", "mcp", "generated", "seed"]) assert.ok(!lines.includes(p), `${p} is in the image`);
});

// The production image is built from the Docker context, which .dockerignore trims. A file the app imports from an excluded
// folder (infra/parameters.json for the /ops Flags tab, CR1-R54.5) must be re-included, or `next build` fails in the image
// while the CI build job, which sees the whole checkout, passes.
test("every file the app imports from a folder .dockerignore excludes is re-included", () => {
  const root = ROOT;
  const lines = read(".dockerignore").split("\n").map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));
  const excludedDirs = lines.filter((l) => !l.startsWith("!") && /^[\w.-]+$/.test(l) && !l.startsWith(".env"));
  const reIncluded = lines.filter((l) => l.startsWith("!")).map((l) => l.slice(1));
  const walk = (d: string): string[] =>
    readdirSync(join(root, d)).flatMap((n) => {
      const p = join(d, n);
      if (statSync(join(root, p)).isDirectory()) return n === "node_modules" ? [] : walk(p);
      return /\.(ts|tsx)$/.test(n) ? [p] : [];
    });
  const missing: string[] = [];
  for (const f of ["app", "components", "src", "mcp"].flatMap(walk)) {
    const text = readFileSync(join(root, f), "utf8");
    for (const m of text.matchAll(/(?:from\s+|import\(\s*)["'](\.{1,2}\/[^"']+)["']/g)) {
      const spec = m[1];
      if (!spec) continue;
      const target = relative(root, resolve(root, dirname(f), spec)).split(sep).join("/");
      const top = target.split("/")[0] ?? "";
      if (!excludedDirs.includes(top)) continue;
      const kept = reIncluded.some((r) => target === r || target.startsWith(`${r}/`) || (r.endsWith("/*.md") && target.startsWith(r.slice(0, -4)) && target.endsWith(".md")));
      if (!kept) missing.push(`${f} imports ${target}`);
    }
  }
  assert.deepEqual(missing, [], "add a ! line to .dockerignore for each");
});

test("the image leaves out the screenshots, the manual, the video stills and local recordings", () => {
  const lines = read(".dockerignore").split("\n").map((l) => l.trim());
  const docs = lines.indexOf("!docs");
  for (const p of ["docs/gallery", "docs/manual", "docs/video"]) assert.ok(lines.indexOf(p) > docs, `${p} is excluded after !docs`);
  for (const p of ["video-out", "tmp", "*.webm", "*.pdf"]) assert.ok(lines.includes(p), p);
});
