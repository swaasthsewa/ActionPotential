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
  const secretNames = ["DATABASE_URL", "DATABASE_MIGRATION_URL", "AUTH_DATABASE_URL", "AUTH_SECRET", "CONSENT_MASTER_KEY", "MCP_KEY_PEPPER", "AI_TEXT_API_KEY", "AI_VISION_API_KEY", "AI_SPEECH_API_KEY", "OPS_DATABASE_URL", "OPS_TOTP_KEY"];
  for (const n of secretNames) assert.equal(manifest.parameters.find((p) => p.name === n)?.secret, true, `${n} must be secret`);
});

test("the manifest holds no secret values", () => {
  for (const p of manifest.parameters) if (p.secret) assert.equal("value" in p, false, `${p.name} must not carry a value`);
});

test("the public demo stack runs with the demo on, in the manifest and in the setup guide (CR1-R11.1, AC-R49.6)", () => {
  const demo = manifest.parameters.find((p) => p.name === "DEMO_ENABLED") as { value?: string; how: string } | undefined;
  assert.equal(demo?.value, "true");
  const guide = read("docs/aws-setup.md");
  assert.match(guide, /^\| `DEMO_ENABLED` \| String \| `true` on the public demo stack/m);
  assert.match(guide, /--name \/actionpotential\/DEMO_ENABLED --type String --value 'true'/);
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

// CR1-R8.2 (CR-D06): per-path body limits in Caddy and a memory limit per container.
const SIZE_UNITS: Record<string, number> = { B: 1, KB: 1000, KIB: 1024, MB: 1000 ** 2, MIB: 1024 ** 2, GB: 1000 ** 3, GIB: 1024 ** 3 };
const bytesOf = (v: string): number => {
  const m = /^(\d+)([A-Za-z]*)$/.exec(v);
  assert.ok(m, `size ${v}`);
  const unit = SIZE_UNITS[(m[2] || "B").toUpperCase()];
  assert.ok(unit, `unit in ${v}`);
  return Number(m[1]) * unit;
};

test("Caddyfile limits the request body per path: uploads go to S3, so only the ledger check is large (CR1-R8.2, CR2-R37.1)", async () => {
  const { MAX_EXPORT_BYTES } = await import("../../src/views/consent.ts");
  const caddy = read("Caddyfile");
  const site = caddy.slice(caddy.indexOf("{$DOMAIN} {"), caddy.indexOf("http://{$DOMAIN}"));
  const matchers = new Map([...site.matchAll(/^\s*@(\w+) (.+)$/gm)].map((m): [string, string] => [m[1] as string, (m[2] as string).trim()]));
  const limits = new Map([...site.matchAll(/request_body @(\w+) \{[^}]*?max_size (\S+)/g)].map((m): [string | undefined, number] => [matchers.get(m[1] as string), bytesOf(m[2] as string)]));
  const consent = limits.get("path /api/consent/verify");
  const other = limits.get("not path /api/consent/verify");
  assert.ok(consent && other, `limits found: ${[...limits.keys()].join("; ")}`);
  assert.ok(consent > MAX_EXPORT_BYTES + 64 * 1024 && consent <= (MAX_EXPORT_BYTES + 64 * 1024) * 1.2, `consent verify ${consent}`);
  assert.ok(other <= 2 * 1024 ** 2, `default ${other}`);
  assert.equal(limits.size, 2, "one limit for the ledger check and one default, no overlap");
  // The upload routes have no large limit of their own: a browser uploads to the bucket, never through the Web process.
  const directives = site.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
  assert.doesNotMatch(directives, /\/api\/imports|\/api\/captures/);
  assert.ok(site.indexOf("request_body") < site.indexOf("reverse_proxy"), "limits sit before the proxy");
});

test("docker-compose.yml sets a memory limit on every container that fits the 2 GiB host", () => {
  const compose = read("docker-compose.yml");
  const services = compose.split(/^services:\s*$/m)[1]?.split(/^volumes:\s*$/m)[0] ?? "";
  const blocks = services.split(/^ {2}(?=[a-z]+:\s*$)/m).filter((b) => /^[a-z]+:/.test(b));
  const mib = new Map(blocks.map((b): [string, number] => {
    const m = /^ {4}mem_limit: (\d+)m$/m.exec(b);
    assert.ok(m, `mem_limit in ${b.split("\n")[0]}`);
    return [b.split(":")[0] ?? "", Number(m[1])];
  }));
  assert.deepEqual(Object.fromEntries(mib), { caddy: 128, web: 768, worker: 512, scheduler: 256 });
  const total = [...mib.values()].reduce((a, b) => a + b, 0);
  assert.ok(total <= 2048 - 256, `${total} MiB leaves room for the OS`);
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
  // ci.yml runs on pull requests and pushes to main (OD-D = A) but never deploys; tests/unit/ci-workflow.test.ts covers it.
  for (const f of ["deploy.yml"]) assert.doesNotMatch(read(`.github/workflows/${f}`), /^\s+(push|pull_request|schedule):/m);
});

test("Dockerfile installs the committed lock file with npm ci, retries and a cached npm folder (CR-O02)", () => {
  const d = read("Dockerfile");
  assert.match(d, /^# syntax=docker\/dockerfile:1\.\d+$/m, "BuildKit syntax for the cache mount");
  assert.match(d, /^COPY package\.json package-lock\.json \.\/$/m, "the lock file is required, not optional");
  assert.match(d, /RUN --mount=type=cache,target=\/root\/\.npm[^\n]* npm ci\b/);
  assert.doesNotMatch(d, /\bnpm install\b/);
  assert.match(d, /npm_config_fetch_retries=\d+/);
});

// CR-02 W3-L3 (CR2-R37.1): the Web process signs presigned uploads, so it reads AWS credentials from the instance role too.
test("web, worker and scheduler all take AWS credentials from the EC2 instance role", () => {
  const compose = read("docker-compose.yml");
  const services = compose.split(/^services:\s*$/m)[1]?.split(/^volumes:\s*$/m)[0] ?? "";
  const blocks = services.split(/^ {2}(?=[a-z]+:\s*$)/m).filter((b) => /^[a-z]+:/.test(b));
  for (const n of ["web", "worker", "scheduler"]) {
    const b = blocks.find((x) => x.startsWith(`${n}:`)) ?? "";
    assert.match(b, /^ {6}AP_CREDENTIALS_SOURCE: ec2$/m, n);
  }
});

test("the previous address redirects to DOMAIN, so receipt links issued under it keep working", () => {
  const caddy = read("Caddyfile");
  assert.match(caddy, /\{\$PREVIOUS_SITE\}\s*\{\s*redir https:\/\/\{\$DOMAIN\}\{uri\} permanent\s*\}/);
  // Unset, the block is a local-only placeholder, never a second public site.
  assert.match(read("docker-compose.yml"), /PREVIOUS_SITE: \$\{PREVIOUS_SITE:-http:\/\/localhost\}/);
  const p = manifest.parameters.find((x) => x.name === "PREVIOUS_SITE");
  assert.ok(p && !p.required && !p.secret, "PREVIOUS_SITE is an optional, plain parameter");
});
