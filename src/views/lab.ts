// The Kiro Lab facts (CR-01 task 42.1; CR1-R45.1, CR1-R45.4, AC-R22, Addendum 15.14 D6). Server module.
// Everything /lab says about how Kiro built the product is read from the repository files when the page is served: the two
// specs, the steering files, the hooks, the build-time MCP configuration, the custom agents, the Kiro power and the build log.
// Counts are worked out from those files, so they stay true as the spec and the log grow. The parsing is pure (labFacts over a
// LabFiles port, unit tested in tests/unit/lab.test.ts against the real files); loadLabFacts binds it to the file system.
// A file that cannot be read is reported as missing rather than guessed. Only the short "what it does" sentences of the
// steering files, hooks and build-time servers are written here, each from the file it describes; the test fails when a
// file is added without one.
// The Expo preview's queue comes from Sample_Data (generated/sample-data.json): the booth cards of the most recent trade show,
// with each capture's tag and note from the seed the sample was built from (buildSeed at the sample's Clock reading).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { TOOL_DESCRIPTIONS, TOOL_NAMES } from "../../mcp/server.ts";
import { buildSeed } from "../../seed/index.ts";
import type { SampleData } from "./sample-data.ts";
import sample from "../../generated/sample-data.json" with { type: "json" };

export const REPO_URL = "https://github.com/swaasthsewa/ActionPotential";
export const blobUrl = (path: string): string => `${REPO_URL}/blob/main/${path}`;
export const treeUrl = (path: string): string => `${REPO_URL}/tree/main/${path}`;

/** Read access to the repository, relative to its root. Null when the file or folder is not there. */
export interface LabFiles {
  read(path: string): string | null;
  /** File and folder names in a folder, sorted. */
  list(dir: string): string[] | null;
}

export interface LabLink {
  label: string;
  path: string;
  href: string;
}

const link = (path: string, label: string = path): LabLink => ({ label, path, href: blobUrl(path) });

// ---------- specs ----------

export interface SpecFacts {
  key: "original" | "cr-01" | "cr-02";
  title: string;
  dir: string;
  dirHref: string;
  /** "requirements-first" from .config.kiro, or null when the spec has no config file. */
  workflow: string | null;
  requirements: number;
  criteria: number;
  designSections: number;
  properties: number;
  tasks: number;
  tasksDone: number;
  subTasks: number;
  subTasksDone: number;
  files: LabLink[];
  missing: string[];
}

export const SPECS = [
  // The original spec states each correctness property as a "### Property n:" heading of design.md (AC-P8 is split into AC-P8a
  // and AC-P8b, so there are 15). CR-01 lists its properties as rows of a table in requirements.md (| CR1-P1 | ... |).
  { key: "original", dir: ".kiro/specs/action-potential", title: "ActionPotential (the original spec)", criterion: /\*\*(AC-R\d+[a-z]?\.\d+(?:\.\d+)?[a-z]?)\*\*/g, propertyIn: "design.md", property: /^### Property (\d+):/gm, taskIds: "number" },
  { key: "cr-01", dir: ".kiro/specs/action-potential-cr-01", title: "Change request 01 (CR-01)", criterion: /\*\*(CR1-R\d+[a-z]?\.\d+(?:\.\d+)?[a-z]?)\*\*/g, propertyIn: "requirements.md", property: /^\| (CR1-P\d+) \|/gm, taskIds: "number" },
  // CR-02 (W2-Z1 request to ZK): the same table rows for its properties (| CR2-P1 | ... |); its tasks are named by wave and
  // zone (- [x] W0-01, - [ ] W2-K4), with no sub-tasks.
  { key: "cr-02", dir: ".kiro/specs/action-potential-cr-02", title: "Change request 02 (CR-02)", criterion: /\*\*(CR2-R\d+[a-z]?\.\d+(?:\.\d+)?[a-z]?)\*\*/g, propertyIn: "requirements.md", property: /^\| (CR2-P\d+) \|/gm, taskIds: "wave" },
] as const;

const COUNT_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

/** The Specs section's heading, with the number of specs in words: "Three specs, each written as requirements, then ...". */
export function specsHeading(count: number): string {
  const word = COUNT_WORDS[count] ?? String(count);
  return `${word} ${count === 1 ? "spec" : "specs"}, each written as requirements, then design, then tasks`;
}

const uniqueMatches = (text: string, re: RegExp): number => new Set([...text.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`))].map((m) => m[1])).size;

/** Requirements are the `### Requirement` headings; acceptance criteria the distinct bold ids (for example **AC-R15.1**). */
export function countRequirements(md: string, criterion: RegExp): { requirements: number; criteria: number } {
  return { requirements: (md.match(/^### Requirement\b/gm) ?? []).length, criteria: uniqueMatches(md, criterion) };
}

/** Design sections are the level-2 headings of design.md. */
export const countDesignSections = (md: string): number => (md.match(/^## /gm) ?? []).length;

/** Correctness properties: the distinct definitions `property` finds (a heading or a table row, see SPECS). */
export const countProperties = (md: string, property: RegExp): number => uniqueMatches(md, property);

/**
 * Top-level tasks are `- [ ] 12.` lines; sub-tasks are indented `- [ ] 12.1` lines. `[x]` marks a task done. With `ids`
 * "wave" (CR-02), top-level tasks are `- [ ] W2-K4` lines (a wave, a dash, then the zone letter and number, or two digits for
 * Z0's wave 0 and 4 tasks), and indented `- [ ] W2-K4.1` lines are sub-tasks.
 */
export function countTasks(md: string, ids: "number" | "wave" = "number"): { tasks: number; tasksDone: number; subTasks: number; subTasksDone: number } {
  const top = [...md.matchAll(ids === "wave" ? /^- \[([ x])\] W\d-[A-Z]?\d+ /gm : /^- \[([ x])\] \d+\. /gm)];
  const sub = [...md.matchAll(ids === "wave" ? /^\s+- \[([ x])\] W\d-[A-Z]?\d+\.\d+ /gm : /^\s+- \[([ x])\] \d+\.\d+ /gm)];
  return { tasks: top.length, tasksDone: top.filter((m) => m[1] === "x").length, subTasks: sub.length, subTasksDone: sub.filter((m) => m[1] === "x").length };
}

function specFacts(files: LabFiles, s: (typeof SPECS)[number]): SpecFacts {
  const p = (f: string) => `${s.dir}/${f}`;
  const req = files.read(p("requirements.md"));
  const des = files.read(p("design.md"));
  const tasks = files.read(p("tasks.md"));
  const config = files.read(p(".config.kiro"));
  let workflow: string | null = null;
  if (config) {
    try {
      const v = (JSON.parse(config) as { workflowType?: unknown }).workflowType;
      workflow = typeof v === "string" ? v : null;
    } catch {
      workflow = null;
    }
  }
  const missing = [["requirements.md", req], ["design.md", des], ["tasks.md", tasks]].filter(([, v]) => v === null).map(([f]) => p(String(f)));
  return {
    key: s.key,
    title: s.title,
    dir: s.dir,
    dirHref: treeUrl(s.dir),
    workflow,
    ...countRequirements(req ?? "", s.criterion),
    designSections: countDesignSections(des ?? ""),
    properties: countProperties((s.propertyIn === "design.md" ? des : req) ?? "", s.property),
    ...countTasks(tasks ?? "", s.taskIds),
    files: [link(p("requirements.md"), "requirements.md"), link(p("design.md"), "design.md"), link(p("tasks.md"), "tasks.md")],
    missing,
  };
}

// ---------- front matter ----------

/** The YAML front matter of a steering, agent or skill file: `key: value`, `key: ["a", "b"]` and `key:` with `  - item` lines. */
export function frontMatter(md: string): Record<string, string | string[]> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return {};
  const out: Record<string, string | string[]> = {};
  let listKey: string | null = null;
  for (const line of (m[1] ?? "").split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && listKey) {
      const prev = out[listKey];
      out[listKey] = [...(Array.isArray(prev) ? prev : []), unquote(item[1] ?? "")];
      continue;
    }
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1] ?? "";
    const raw = (kv[2] ?? "").trim();
    listKey = raw === "" ? key : null;
    if (raw === "") out[key] = [];
    else if (raw.startsWith("[")) {
      try {
        const v: unknown = JSON.parse(raw);
        out[key] = Array.isArray(v) ? v.map(String) : raw;
      } catch {
        out[key] = raw;
      }
    } else out[key] = unquote(raw);
  }
  return out;
}

const unquote = (s: string): string => s.trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
const asList = (v: string | string[] | undefined): string[] => (Array.isArray(v) ? v : v === undefined || v === "" ? [] : [v]);
const asText = (v: string | string[] | undefined): string => (Array.isArray(v) ? v.join(", ") : (v ?? ""));
const firstHeading = (md: string): string => (/^# (.+)$/m.exec(md)?.[1] ?? "").replace(/`/g, "").trim();

// ---------- steering ----------

export interface SteeringFacts {
  file: string;
  title: string;
  /** always, fileMatch or manual, from the front matter. */
  inclusion: string;
  patterns: string[];
  does: string;
  link: LabLink;
}

/** What each steering file does, in one sentence written from the file itself. */
export const STEERING_DOES: Readonly<Record<string, string>> = {
  "product.md": "Who the product is for, its promise, the non-goals and the rule that splits [GP] from [Post-GP] work.",
  "tech.md": "The stack and the backend rules: tenancy and RLS, append-only records, audit, provider ports, the AI gateway, the consent gate and secrets.",
  "structure.md": "The folder layout, naming, where tests go and the working rules for every task.",
  "build-workflow.md": "How the CR-01 spec is built: a whole phase at a time, a gate at the end of each phase, park and continue, one report per phase.",
  "compliance.md": "Consent and import rules: lawful bases under the DPDP Act, minors, channels, what may never be done or claimed, and retention.",
  "prompts.md": "How each AI purpose is laid out under prompts/, with its rules: untrusted data blocks, schema-only output, verbatim quotes, guards and red-team cases.",
  "ui.md": "Design tokens, themes, contrast, accessibility, motion, phone-first layout and the Simulated labels.",
  "copy-voice.md": "The plain-English voice for product copy, docs and drafts, with the banned words and example sentences.",
};

const INCLUSION_ORDER = ["always", "fileMatch", "manual"];

function steeringFacts(files: LabFiles): SteeringFacts[] {
  const dir = ".kiro/steering";
  return (files.list(dir) ?? [])
    .filter((f) => f.endsWith(".md"))
    .map((file) => {
      const md = files.read(`${dir}/${file}`) ?? "";
      const fm = frontMatter(md);
      return { file, title: firstHeading(md), inclusion: asText(fm.inclusion) || "always", patterns: asList(fm.fileMatchPattern), does: STEERING_DOES[file] ?? "", link: link(`${dir}/${file}`, file) };
    })
    .sort((a, b) => INCLUSION_ORDER.indexOf(a.inclusion) - INCLUSION_ORDER.indexOf(b.inclusion) || a.file.localeCompare(b.file));
}

// ---------- hooks ----------

export interface HookFacts {
  /** "H1" to "H10", from the file name. */
  id: string;
  name: string;
  trigger: string;
  matcher: string | null;
  command: string;
  /** The script the command runs, linked, when it is a file of the repository. */
  script: LabLink | null;
  does: string;
  link: LabLink;
}

/** What each hook does, from its script's header (scripts/hooks/<hook>.ts) and the README. */
export const HOOK_DOES: Readonly<Record<string, string>> = {
  H1: "Runs the saved importer's unit and property tests and hands the failing case to the agent.",
  H2: "Adds the missing workspace_id, forced row-level security and policy to a new migration, then fails if anything is still missing.",
  H3: "Checks that audit_log, the consent tables and ledger_checkpoints keep their no-update and no-delete triggers.",
  H4: "Runs the red-team cases of the saved prompt's purpose.",
  H5: "Checks the saved page, component or doc for banned words and claims.",
  H6: "Recomputes every declared text and background contrast pair, then runs the axe suite at 1440 px and 360 px.",
  H7: "Before the agent's shell runs a git commit, scans the staged changes for secrets and personal data, and blocks the commit when it finds any.",
  H8: "Reports the tasks and tests that cite each changed requirement id.",
  H9: "Rebuilds the demo seed, checks its sample files parse to the promised counts, then runs the demo and seed tests.",
  H10: "After a task, reminds the agent to update the feature's docs page and the build log.",
};

interface HookFile {
  hooks?: { name?: unknown; trigger?: unknown; matcher?: unknown; action?: { type?: unknown; command?: unknown; prompt?: unknown } }[];
}

function hookFacts(files: LabFiles): HookFacts[] {
  const dir = ".kiro/hooks";
  const out: HookFacts[] = [];
  for (const file of files.list(dir) ?? []) {
    const n = /^h(\d+)-.*\.json$/.exec(file)?.[1];
    if (!n) continue;
    let parsed: HookFile;
    try {
      parsed = JSON.parse(files.read(`${dir}/${file}`) ?? "{}") as HookFile;
    } catch {
      continue;
    }
    const h = parsed.hooks?.[0];
    if (!h) continue;
    const id = `H${n}`;
    const command = typeof h.action?.command === "string" ? h.action.command : typeof h.action?.prompt === "string" ? "Asks the agent" : "";
    const scriptPath = /\b(scripts\/hooks\/[\w-]+\.ts)\b/.exec(command)?.[1] ?? null;
    out.push({
      id,
      name: typeof h.name === "string" ? h.name : id,
      trigger: typeof h.trigger === "string" ? h.trigger : "",
      matcher: typeof h.matcher === "string" ? h.matcher : null,
      command,
      script: scriptPath && files.read(scriptPath) !== null ? link(scriptPath) : null,
      does: HOOK_DOES[id] ?? "",
      link: link(`${dir}/${file}`, file),
    });
  }
  return out.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
}

// ---------- MCP ----------

export interface BuildServerFacts {
  name: string;
  /** The launcher and the package it starts, for example "npx" and "@playwright/mcp@latest". */
  command: string;
  pkg: string;
  /** Environment variables the entry refers to (names only, never values). */
  envRefs: string[];
  /** For the fetch server: the hosts it may read. */
  allowedHosts: string[];
  does: string;
}

/** What each build-time server is for, from .kiro/settings/mcp.json and docs/mcp-and-power.md. */
export const BUILD_SERVER_DOES: Readonly<Record<string, string>> = {
  postgres: "Read-only SQL against a development database, through the connection in AP_READONLY_DATABASE_URL.",
  browser: "Browser automation with Playwright, to open and check pages.",
  fetch: "Reads web pages from a fixed list of documentation and DPDP sites only; every other host is refused, redirects included.",
  github: "Issues and pull requests on GitHub, with a token from the environment.",
};

interface McpFile {
  mcpServers?: Record<string, { command?: unknown; args?: unknown; env?: unknown; type?: unknown }>;
}

const envRefsOf = (v: unknown): string[] => [...new Set([...JSON.stringify(v ?? null).matchAll(/\$\{([A-Z][A-Z0-9_]*)\}/g)].map((m) => m[1] ?? ""))].filter(Boolean);

function buildServers(files: LabFiles): BuildServerFacts[] {
  let parsed: McpFile;
  try {
    parsed = JSON.parse(files.read(".kiro/settings/mcp.json") ?? "{}") as McpFile;
  } catch {
    return [];
  }
  return Object.entries(parsed.mcpServers ?? {}).map(([name, s]) => {
    const args = Array.isArray(s.args) ? s.args.filter((a): a is string => typeof a === "string") : [];
    const hostsAt = args.indexOf("--allowed-hosts");
    return {
      name,
      command: typeof s.command === "string" ? s.command : "",
      pkg: args.find((a) => !a.startsWith("-") && !a.startsWith("${")) ?? "",
      envRefs: envRefsOf({ args: s.args, env: s.env }),
      allowedHosts: hostsAt >= 0 ? args.slice(hostsAt + 1).filter((a) => !a.startsWith("-")) : [],
      does: BUILD_SERVER_DOES[name] ?? "",
    };
  });
}

export interface McpToolFacts {
  name: string;
  description: string;
}

// ---------- power and agents ----------

export interface SkillFacts {
  name: string;
  description: string;
  link: LabLink;
}

export interface PowerFacts {
  name: string;
  version: string;
  description: string;
  /** The MCP servers the power's mcp.json starts, with the command. */
  servers: { name: string; command: string; envRefs: string[] }[];
  skills: SkillFacts[];
  files: LabLink[];
}

function powerFacts(files: LabFiles): PowerFacts {
  let plugin: { name?: unknown; version?: unknown; description?: unknown } = {};
  let mcp: McpFile = {};
  try {
    plugin = JSON.parse(files.read("power/plugin.json") ?? "{}") as typeof plugin;
  } catch {
    plugin = {};
  }
  try {
    mcp = JSON.parse(files.read("power/mcp.json") ?? "{}") as McpFile;
  } catch {
    mcp = {};
  }
  const skills: SkillFacts[] = (files.list("power/skills") ?? [])
    .map((dir) => ({ dir, md: files.read(`power/skills/${dir}/SKILL.md`) }))
    .filter((s): s is { dir: string; md: string } => s.md !== null)
    .map(({ dir, md }) => {
      const fm = frontMatter(md);
      return { name: asText(fm.name) || dir, description: asText(fm.description), link: link(`power/skills/${dir}/SKILL.md`, `skills/${dir}/SKILL.md`) };
    });
  const servers = Object.entries(mcp.mcpServers ?? {}).map(([name, s]) => {
    const args = Array.isArray(s.args) ? s.args.filter((a): a is string => typeof a === "string") : [];
    return { name, command: [typeof s.command === "string" ? s.command : "", ...args].join(" ").trim(), envRefs: envRefsOf(s.env) };
  });
  const powerFiles = ["power/plugin.json", "power/mcp.json", "power/dev.kiro/INSTRUCTIONS.md"].filter((p) => files.read(p) !== null).map((p) => link(p, p.replace(/^power\//, "")));
  return {
    name: typeof plugin.name === "string" ? plugin.name : "",
    version: typeof plugin.version === "string" ? plugin.version : "",
    description: typeof plugin.description === "string" ? plugin.description : "",
    servers,
    skills,
    files: powerFiles,
  };
}

export interface AgentFacts {
  name: string;
  description: string;
  tools: string[];
  /** The steering files the agent loads, as file names. */
  resources: string[];
  link: LabLink;
}

function agentFacts(files: LabFiles): AgentFacts[] {
  const dir = ".kiro/agents";
  return (files.list(dir) ?? [])
    .filter((f) => f.endsWith(".md"))
    .map((file) => {
      const fm = frontMatter(files.read(`${dir}/${file}`) ?? "");
      return {
        name: asText(fm.name) || file.replace(/\.md$/, ""),
        description: asText(fm.description),
        tools: asList(fm.tools),
        resources: asList(fm.resources).map((r) => r.replace(/^file:\/\//, "").replace(/^\.kiro\/steering\//, "")),
        link: link(`${dir}/${file}`, file),
      };
    });
}

// ---------- build log ----------

/**
 * Entries are the level-2 and level-3 headings after "## Entries", outside code fences (the template inside a fence is not
 * one). Early entries were written as `###` under "## Entries", later ones as `##` of their own.
 */
export function countBuildLogEntries(md: string): number {
  let inFence = false;
  let inEntries = false;
  let n = 0;
  for (const line of md.split(/\r?\n/)) {
    if (/^(```|~~~)/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^## Entries\s*$/.test(line)) inEntries = true;
    else if (inEntries && /^#{2,3} \S/.test(line)) n++;
  }
  return n;
}

// ---------- all of it ----------

export interface LabFacts {
  specs: SpecFacts[];
  steering: SteeringFacts[];
  hooks: HookFacts[];
  buildServers: BuildServerFacts[];
  mcpConfig: LabLink;
  tools: McpToolFacts[];
  serverFiles: LabLink[];
  power: PowerFacts;
  agents: AgentFacts[];
  buildLog: { entries: number; link: LabLink; docsHref: string };
  readme: LabLink;
  usageDoc: { link: LabLink; docsHref: string };
}

export function labFacts(files: LabFiles): LabFacts {
  return {
    specs: SPECS.map((s) => specFacts(files, s)),
    steering: steeringFacts(files),
    hooks: hookFacts(files),
    buildServers: buildServers(files),
    mcpConfig: link(".kiro/settings/mcp.json"),
    tools: TOOL_NAMES.map((name) => ({ name, description: TOOL_DESCRIPTIONS[name] })),
    serverFiles: ["mcp/server.ts", "mcp/pg-adapters.ts", "mcp/main.ts", "docs/mcp-and-power.md"].map((p) => link(p)),
    power: powerFacts(files),
    agents: agentFacts(files),
    buildLog: { entries: countBuildLogEntries(files.read("docs/build-log.md") ?? ""), link: link("docs/build-log.md"), docsHref: "/docs/build-log" },
    readme: { label: "README: How Kiro was used", path: "README.md", href: `${REPO_URL}#how-kiro-was-used` },
    usageDoc: { link: link("docs/kiro-usage.md"), docsHref: "/docs/kiro-usage" },
  };
}

/** The file-system port, rooted at the repository (the Web process's working directory). */
export function repoFiles(root: string): LabFiles {
  return {
    read(path) {
      try {
        return readFileSync(join(root, path), "utf8");
      } catch {
        return null;
      }
    },
    list(dir) {
      try {
        return readdirSync(join(root, dir)).sort();
      } catch {
        return null;
      }
    },
  };
}

export const loadLabFacts = (root: string = process.cwd()): LabFacts => labFacts(repoFiles(root));

// ---------- the Expo preview on Sample_Data ----------

export type PreviewTag = "hot" | "warm" | "cold";

export interface ExpoPreviewItem {
  id: string;
  mode: "Card photo";
  tag: PreviewTag;
  note: string;
}

export interface ExpoPreviewData {
  eventName: string;
  items: ExpoPreviewItem[];
}

/**
 * The booth cards of the most recent trade show in Sample_Data, newest last as captured, each with the tag and note its seed
 * capture holds. Only the mode, tag and note are kept: the preview shows no name, email or phone.
 */
export function expoPreviewData(sample: Pick<SampleData, "builtAt" | "sources">): ExpoPreviewData {
  const seed = buildSeed(new Date(sample.builtAt));
  const expo = seed.events.filter((e) => e.kind === "trade_show" && e.captures.length > 0).sort((a, b) => b.endsOn.localeCompare(a.endsOn))[0];
  if (!expo) return { eventName: "", items: [] };
  const cards = sample.sources.filter((s) => s.kind === "card" && s.label.endsWith(`, ${expo.name}`));
  const items = cards.flatMap((s): ExpoPreviewItem[] => {
    const name = /^Card of (.+), /.exec(s.label)?.[1];
    const c = expo.captures.find((x) => x.name === name);
    return c ? [{ id: s.id, mode: "Card photo", tag: c.hot ? "hot" : "warm", note: c.note }] : [];
  });
  return { eventName: expo.name, items };
}

/** The preview of /lab, from the committed Sample_Data. */
export const labExpoPreview = (): ExpoPreviewData => expoPreviewData(sample as SampleData);
