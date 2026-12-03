// CR-02 W3-L7 (CR2-R41.1, CR-O02): scripts/deploy/push-and-deploy.sh waits for the SSM result for a bounded time. The script
// runs with fake `aws` and `docker` commands on PATH (no AWS, no Docker): a status that never settles ends with exit code 2
// after DEPLOY_WAIT_SECONDS, Success ends with 0, and Failed with 1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
// The deploy script runs under bash on Linux or macOS (the owner's machine or CI), with fake commands on PATH; Windows has neither.
const skip = process.platform === "win32" ? "bash script with fake commands on PATH; not run on Windows" : false;
const SCRIPT = join(ROOT, "scripts/deploy/push-and-deploy.sh");

/** Runs the script with a fake `aws` whose get-command-invocation answers `status`, and returns the exit code and output. */
function run(status: string, env: Record<string, string> = {}) {
  const bin = mkdtempSync(join(tmpdir(), "ap-deploy-"));
  try {
    writeFileSync(
      join(bin, "aws"),
      [
        "#!/usr/bin/env bash",
        'case "$*" in',
        `  *) echo "$*" >> ${JSON.stringify(join(bin, "calls.log"))} ;;`,
        "esac",
        'case "$*" in',
        '  *"ecr get-login-password"*) echo fake-password ;;',
        '  *"ssm send-command"*) echo cmd-0001 ;;',
        `  *"--query Status"*) echo ${status} ;;`,
        '  *"get-command-invocation"*) echo "line from the host" ;;',
        '  *) echo "unexpected aws call: $*" >&2; exit 9 ;;',
        "esac",
      ].join("\n"),
    );
    writeFileSync(join(bin, "docker"), "#!/usr/bin/env bash\ncat > /dev/null\nexit 0\n");
    for (const f of ["aws", "docker"]) chmodSync(join(bin, f), 0o755);
    const started = Date.now();
    const r = spawnSync("bash", [SCRIPT, "i-0123456789abcdef0", "abc123"], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 30_000,
      env: { NODE_ENV: "test", PATH: `${bin}:${process.env.PATH ?? ""}`, SKIP_BUILD: "1", AWS_REGION: "ap-south-1", AWS_ACCOUNT_ID: "111111111111", DEPLOY_POLL_SECONDS: "1", ...env },
    });
    const calls = existsSync(join(bin, "calls.log")) ? readFileSync(join(bin, "calls.log"), "utf8").trim().split("\n") : [];
    return { code: r.status, out: `${r.stdout}${r.stderr}`, ms: Date.now() - started, calls };
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
}

test("a status that never settles stops after DEPLOY_WAIT_SECONDS with exit code 2 and the way to check it", { skip }, () => {
  const r = run("InProgress", { DEPLOY_WAIT_SECONDS: "2" });
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /no result after 2 seconds \(last status: InProgress\)/);
  assert.match(r.out, /aws ssm get-command-invocation --region ap-south-1 --command-id cmd-0001/);
  assert.ok(r.ms < 15_000, `bounded: ${r.ms} ms`);
  assert.equal(r.calls.filter((c) => c.includes("ssm send-command")).length, 1, "sent once");
});

test("Success prints the host output and exits 0; Failed prints the tail and exits 1", { skip }, () => {
  const ok = run("Success", { DEPLOY_WAIT_SECONDS: "5" });
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /line from the host/);
  const failed = run("Failed", { DEPLOY_WAIT_SECONDS: "5" });
  assert.equal(failed.code, 1, failed.out);
  assert.match(failed.out, /deploy Failed/);
});

test("a wait or poll time that is not a whole number is refused before anything is sent", { skip }, () => {
  const cases: Record<string, string>[] = [{ DEPLOY_WAIT_SECONDS: "soon" }, { DEPLOY_WAIT_SECONDS: "-5" }, { DEPLOY_POLL_SECONDS: "0" }, { DEPLOY_POLL_SECONDS: "1.5" }];
  for (const env of cases) {
    const r = run("Success", env);
    assert.equal(r.code, 1, JSON.stringify(env));
    assert.match(r.out, /must be a whole number/);
    assert.deepEqual(r.calls, [], "no AWS call was made");
  }
});
