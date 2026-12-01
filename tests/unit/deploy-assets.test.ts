// Static checks on the deployment files (tasks 12.1 to 12.3). They read files only; nothing here runs Docker, Caddy or AWS.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

interface Manifest {
  path: string;
  parameters: { name: string; secret: boolean; required: boolean; how: string }[];
}
const manifest = JSON.parse(read("infra/parameters.json")) as Manifest;

const envShapeKeys = (): string[] => {
  const src = read("src/platform/config/index.ts");
  const body = /export interface EnvShape \{([\s\S]*?)\n\}/.exec(src)?.[1] ?? "";
  return [...body.matchAll(/^\s{2}([A-Z][A-Z0-9_]+)\??:/gm)].map((m) => m[1] as string);
};

test("every EnvShape key is listed in the SSM parameter manifest", () => {
  const keys = envShapeKeys();
  assert.ok(keys.length >= 17, `found ${keys.length} EnvShape keys`);
  const listed = new Set(manifest.parameters.map((p) => p.name));
  for (const k of keys) assert.ok(listed.has(k), `${k} missing from infra/parameters.json`);
  assert.ok(listed.has("DOMAIN"), "Caddy needs DOMAIN");
});

test("the manifest has unique names, the right path, and marks every secret as SecureString", () => {
  assert.equal(manifest.path, "/actionpotential");
  const names = manifest.parameters.map((p) => p.name);
  assert.equal(new Set(names).size, names.length);
  const secretNames = ["DATABASE_URL", "DATABASE_MIGRATION_URL", "AUTH_DATABASE_URL", "AUTH_SECRET", "CONSENT_MASTER_KEY", "MCP_KEY_PEPPER", "AI_TEXT_API_KEY", "AI_VISION_API_KEY", "AI_SPEECH_API_KEY"];
  for (const n of secretNames) assert.equal(manifest.parameters.find((p) => p.name === n)?.secret, true, `${n} must be secret`);
});

test("the manifest holds no secret values", () => {
  for (const p of manifest.parameters) if (p.secret) assert.equal("value" in p, false, `${p.name} must not carry a value`);
});

test("required parameters in the manifest are the ones parseEnv requires, plus deployment keys", () => {
  const required = new Set(manifest.parameters.filter((p) => p.required).map((p) => p.name));
  for (const k of ["NODE_ENV", "APP_BASE_URL", "DATABASE_URL", "AUTH_SECRET", "CONSENT_MASTER_KEY", "AUTH_DATABASE_URL", "DOMAIN", "S3_BUCKET"]) assert.ok(required.has(k), k);
});

test("docker-compose.yml has caddy, web, worker and scheduler, each restart unless-stopped", () => {
  const compose = read("docker-compose.yml");
  const services = compose.split(/^services:\s*$/m)[1]?.split(/^volumes:\s*$/m)[0] ?? "";
  const blocks = services.split(/^ {2}(?=[a-z]+:\s*$)/m).filter((b) => /^[a-z]+:/.test(b));
  const names = blocks.map((b) => /^([a-z]+):/.exec(b)?.[1]);
  assert.deepEqual([...names].sort(), ["caddy", "scheduler", "web", "worker"]);
  for (const b of blocks) assert.match(b, /restart: unless-stopped/, `restart policy in ${b.split("\n")[0]}`);
  for (const n of ["web", "worker", "scheduler"]) {
    const b = blocks.find((x) => x.startsWith(`${n}:`)) ?? "";
    assert.match(b, /env_file: \.env/, `${n} reads .env`);
    assert.match(b, new RegExp(`actionpotential/${n}:`), `${n} image name`);
  }
});

test("web is published on loopback only; caddy owns 80 and 443", () => {
  const compose = read("docker-compose.yml");
  assert.match(compose, /"127\.0\.0\.1:3000:3000"/);
  assert.doesNotMatch(compose, /^\s+- "3000:3000"/m);
  assert.match(compose, /"80:80"/);
  assert.match(compose, /"443:443"/);
});

test("Caddyfile uses DOMAIN from the environment, redirects HTTP to HTTPS and proxies to web", () => {
  const caddy = read("Caddyfile");
  assert.match(caddy, /\{\$DOMAIN\}\s*\{/);
  assert.match(caddy, /http:\/\/\{\$DOMAIN\}\s*\{[\s\S]*redir https:\/\/\{\$DOMAIN\}\{uri\} permanent/);
  assert.match(caddy, /reverse_proxy web:3000/);
});

test("Dockerfile has web, worker and scheduler targets and runs as a non-root user", () => {
  const d = read("Dockerfile");
  for (const t of ["web", "worker", "scheduler"]) assert.match(d, new RegExp(`^FROM runtime AS ${t}$`, "m"));
  assert.match(d, /^USER node$/m);
});

test("Dockerfile trusts the RDS CA bundle for all targets", () => {
  const d = read("Dockerfile");
  assert.match(d, /truststore\.pki\.rds\.amazonaws\.com\/global\/global-bundle\.pem/);
  assert.match(d, /^ENV NODE_EXTRA_CA_CERTS=\/etc\/ssl\/rds\/global-bundle\.pem$/m);
  assert.ok(d.indexOf("NODE_EXTRA_CA_CERTS") < d.indexOf("AS web"));
  assert.match(d, /apt-get install -y --no-install-recommends ca-certificates curl/);
});

test("push-and-deploy supports SKIP_BUILD with a required tag", () => {
  const s = read("scripts/deploy/push-and-deploy.sh");
  assert.match(s, /SKIP_BUILD/);
  assert.match(s, /SKIP_BUILD=1 needs the image tag/);
});

test("deploy script migrates, checks /api/health and rolls back to the previous tag", () => {
  const s = read("scripts/deploy/deploy.sh");
  assert.match(s, /scripts\/migrate\.ts/);
  assert.match(s, /\/api\/health/);
  assert.match(s, /PREVIOUS/);
  assert.match(s, /rolling back/);
  assert.match(s, /^set -euo pipefail$/m);
});

test("no workflow runs deploys automatically", () => {
  for (const f of ["ci.yml"]) assert.doesNotMatch(read(`.github/workflows/${f}`), /^\s+(push|pull_request|schedule):/m);
});
