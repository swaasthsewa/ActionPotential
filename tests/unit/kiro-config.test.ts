// Kiro MCP configuration and the importer-builder agent (CR1-R10.1, CR1-R10.2, CR-T03; AC-R18.1, AC-R18.2, AC-R18.4,
// AC-R21.1). The fetch server is one that exists and is limited to a host allow-list; the agent writes tests where
// `npm test` runs them, with the tools this project uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as schemaKit from "../../src/platform/ai-gateway/schema-kit.ts";

interface Server {
  command: string;
  args: string[];
  env: Record<string, string>;
  disabled?: boolean;
}
const mcp = JSON.parse(readFileSync(".kiro/settings/mcp.json", "utf8")) as { mcpServers: Record<string, Server> };
const servers = mcp.mcpServers;
const agent = readFileSync(".kiro/agents/importer-builder.md", "utf8");
const npmTestGlob = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: { test: string } }).scripts.test;

test("the MCP configuration has the four build-time servers, keys by environment reference only (AC-R18.1, AC-R18.2)", () => {
  assert.deepEqual(Object.keys(servers).sort(), ["browser", "fetch", "github", "postgres"]);
  for (const [name, s] of Object.entries(servers)) {
    for (const [k, v] of Object.entries(s.env)) assert.match(v, /^\$\{[A-Z][A-Z0-9_]*\}$/, `${name}.${k}`);
    for (const a of s.args) assert.doesNotMatch(a, /:\/\/[^$]*@|ghp_|AKIA/, `${name} holds no secret in its arguments`);
  }
});

test("the fetch server is the published mcp-server-fetch, pinned, started with uvx (CR1-R10.1)", () => {
  const f = servers.fetch;
  assert.ok(f);
  assert.equal(f.command, "uvx");
  assert.match(f.args[0] ?? "", /^mcp-server-fetch@\d+\.\d+\.\d+$/, "a pinned release that has --allowed-hosts");
  assert.doesNotMatch(JSON.stringify(mcp), /@modelcontextprotocol\/server-fetch/, "that npm package does not exist");
  assert.ok(f.args.includes("--no-readability-js"), "no npm install at run time, outside the allow-list");
  assert.notEqual(f.disabled, true);
});

test("the fetch server reaches only listed documentation and DPDP hosts (AC-R18.4)", () => {
  const args = servers.fetch?.args ?? [];
  const at = args.indexOf("--allowed-hosts");
  assert.ok(at > 0, "--allowed-hosts is set");
  const hosts = args.slice(at + 1);
  assert.ok(hosts.length >= 5, `${hosts.length} hosts`);
  for (const h of hosts) {
    // Exact host names only: no scheme, port, path, wildcard or further option after the list.
    assert.match(h, /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/, h);
  }
  assert.equal(new Set(hosts).size, hosts.length, "no duplicates");
  for (const h of ["nodejs.org", "nextjs.org", "www.postgresql.org"]) assert.ok(hosts.includes(h), `library docs: ${h}`);
  assert.ok(hosts.some((h) => h.endsWith("meity.gov.in")) && hosts.includes("egazette.gov.in"), "the DPDP Act and Rules");
});

test("the importer-builder agent writes tests where npm test runs them (CR1-R10.2, AC-R21.1)", () => {
  assert.equal(npmTestGlob.includes('"tests/unit/*.test.ts"'), true, "npm test runs tests/unit/*.test.ts only");
  const testPaths = [...agent.matchAll(/`(tests\/[^`\s]+)`/g)].map((m) => m[1] as string);
  assert.ok(testPaths.length >= 3, testPaths.join(", "));
  for (const p of testPaths) {
    if (p === "tests/unit/*.test.ts") continue; // the glob itself
    const concrete = p.replace(/<[a-z]+>/g, "chat");
    assert.match(concrete, /^tests\/unit\/[^/*]+\.ts$/, `${p} is a file directly in tests/unit/`);
    if (p.includes("<")) assert.match(concrete, /^tests\/unit\/[^/]+\.test\.ts$/, `${p} matches tests/unit/*.test.ts`);
    else assert.ok(existsSync(p), `${p} exists`);
  }
  assert.doesNotMatch(agent, /tests\/property\/|tests\/unit\/import-<source>\//, "no folders npm test skips");
});

test("the importer-builder agent names this project's tools: node:test and schema-kit.ts, not Zod or fast-check", () => {
  assert.match(agent, /`node:test`/);
  assert.match(agent, /src\/platform\/ai-gateway\/schema-kit\.ts/);
  for (const name of [...agent.matchAll(/`(defineSchema|strictObject|str|oneOf|isRecord)`/g)].map((m) => m[1] as string)) {
    assert.equal(typeof (schemaKit as Record<string, unknown>)[name], "function", `schema-kit exports ${name}`);
  }
  assert.doesNotMatch(agent, /with fast-check|Zod schema|\b(?:npx|npm run|npm exec) (?:vitest|jest|fast-check)\b/i);
  for (const p of [...agent.matchAll(/`((?:src|scripts)\/[\w./-]+\.ts)`/g)].map((m) => m[1] as string)) assert.ok(existsSync(p), `${p} exists`);
  assert.match(agent, /IMPORTER_TESTS/, "tells the agent to map its tests for hook H1");
});
