// The Kiro power in power/ (task 27): AC-R20.1, AC-R20.2, AC-R20.3, AC-R19.8, AC-R27.4. Checks the files are well-formed, that
// mcp.json starts mcp/main.ts with the MCP_Key from an environment reference only, that the skills call real tools only, and
// that nothing in power/ holds a secret or banned copy. The demo prompt itself (AC-R20.4) needs Kiro and a Demo_Copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { walk } from "../../scripts/lib/files.ts";
import { scanFiles } from "../../scripts/scan-secrets.ts";
import { checkText } from "../../scripts/check-copy.ts";
import { TOOL_NAMES } from "../../mcp/server.ts";
import { MCP_KEY_PREFIX } from "../../src/modules/mcp-key/index.ts";

const json = (p: string) => JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
const ENV_REF = /^\$\{[A-Z][A-Z0-9_]*\}$/;
const SKILLS = ["event-follow-up", "consent-audit"];

function frontmatter(text: string): Record<string, string> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, "SKILL.md starts with a frontmatter block");
  return Object.fromEntries(m[1].split("\n").map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()]));
}

test("the manifest names the power and the words that activate it", () => {
  const m = json("power/plugin.json");
  assert.equal(m.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
  assert.match(String(m.name), /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.match(String(m.version), /^\d+\.\d+\.\d+$/);
  assert.ok(String(m.description).length > 20);
  assert.ok(typeof (m.author as { name?: unknown })?.name === "string");
  const keywords = m.keywords as string[];
  assert.ok(Array.isArray(keywords) && keywords.length > 0 && keywords.every((k) => typeof k === "string"));
  for (const word of ["actionpotential", "expo"]) assert.ok(keywords.includes(word), word);
});

test("mcp.json starts mcp/main.ts over stdio with every secret taken from an environment reference", () => {
  const m = json("power/mcp.json");
  const servers = m.mcpServers as Record<string, { type?: string; command: string; args: string[]; env: Record<string, string> }>;
  assert.deepEqual(Object.keys(servers), ["action-potential"]);
  const s = servers["action-potential"];
  assert.equal(s.type, "stdio");
  assert.equal(s.command, "node");
  assert.ok(s.args.includes("--experimental-strip-types"));
  const entry = s.args.find((a) => a.endsWith("/mcp/main.ts"));
  assert.ok(entry, "an argument points at mcp/main.ts");
  assert.match(entry!, /^\$\{[A-Z_]+\}\/mcp\/main\.ts$/, "the checkout folder is an environment reference");
  assert.ok(existsSync(entry!.replace(/^\$\{[A-Z_]+\}/, ".")), "mcp/main.ts exists in this checkout");
  assert.match(s.env.MCP_KEY, ENV_REF);
  for (const k of ["MCP_KEY", "DATABASE_URL", "CONSENT_MASTER_KEY", "AUTH_SECRET", "APP_BASE_URL"]) assert.match(s.env[k] ?? "", ENV_REF, k);
  for (const [k, v] of Object.entries(s.env)) assert.ok(ENV_REF.test(v) || (k === "NODE_ENV" && v === "production"), `${k} is a reference`);
});

test("each skill has a SKILL.md whose name matches its folder and which calls real tools only", () => {
  for (const name of SKILLS) {
    const text = readFileSync(`power/skills/${name}/SKILL.md`, "utf8");
    const fm = frontmatter(text);
    assert.equal(fm.name, name);
    assert.ok((fm.description ?? "").length > 20);
    const called = [...text.matchAll(/[Cc]all `([a-z_]+)`/g)].map((x) => x[1]);
    assert.ok(called.length > 0);
    for (const tool of called) assert.ok((TOOL_NAMES as readonly string[]).includes(tool), `${name} calls unknown tool ${tool}`);
    assert.doesNotMatch(text, /`(approve|hand_over|send|withdraw|delete)(_[a-z_]+)?`/, "no write tool is named");
  }
});

test("event-follow-up covers hot leads, drafts for approval and consent gaps (AC-R20.2)", () => {
  const text = readFileSync("power/skills/event-follow-up/SKILL.md", "utf8");
  for (const tool of ["search_people", "explain_consent", "get_timeline", "draft_follow_up"]) assert.match(text, new RegExp(`\`${tool}\``));
  assert.match(text, /`hot` first/);
  assert.match(text, /Approval desk/);
  assert.match(text, /Consent gaps/);
  assert.match(text, /\*Simulated\*/);
});

test("consent-audit verifies the ledger and lists the people with no basis, changing nothing (AC-R20.3)", () => {
  const text = readFileSync("power/skills/consent-audit/SKILL.md", "utf8");
  assert.match(text, /`verify_ledger`/);
  assert.match(text, /People with no basis/);
  assert.doesNotMatch(text, /`draft_follow_up`/);
  assert.match(text, /Not legal advice/);
});

test("the power overview lists every tool of the server", () => {
  const text = readFileSync("power/dev.kiro/INSTRUCTIONS.md", "utf8");
  for (const tool of TOOL_NAMES) assert.match(text, new RegExp(`\\| \`${tool}\` \\|`), tool);
});

test("nothing in power/ holds a secret, a key, a connection string or banned copy", () => {
  const files = walk("power");
  assert.ok(files.length >= 5);
  assert.deepEqual(scanFiles(files), []);
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    assert.ok(!text.includes(MCP_KEY_PREFIX), `${f} holds no MCP key`);
    assert.doesNotMatch(text, /postgres(ql)?:\/\//i, `${f} holds no connection string`);
    if (f.endsWith(".md")) {
      assert.deepEqual(checkText(f, text), [], f);
      assert.doesNotMatch(text, /!(?!\[)/, `${f} uses no exclamation marks`);
    }
  }
});
