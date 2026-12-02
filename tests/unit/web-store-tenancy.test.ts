// CR1-R1.2 and CR1-R1.4: the Web process builds every workspace store on the transaction-bound client.
// A static guard over the Web code (app/, components/, src/web-data.ts): the autocommitting pool client may reach only the
// definer-function resolvers listed below, nothing imports the removed dataClient(), and no Web file opens its own pool.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createPgTx } from "../../src/platform/tenancy/pg-tx.ts";
import { rel } from "./posix-path.ts";

const ROOT = join(import.meta.dirname, "..", "..");

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const webFiles = [...files(join(ROOT, "app")), ...files(join(ROOT, "components")), join(ROOT, "src", "web-data.ts")];

test("no Web file calls the removed dataClient()", () => {
  const offenders = webFiles.filter((f) => !f.endsWith("web-data.ts") && /\bdataClient\b/.test(readFileSync(f, "utf8").replace(/\/\/.*$/gm, "")));
  assert.deepEqual(offenders.map((f) => rel(ROOT, f)), []);
});

// The health probe keeps its own small pool for `SELECT 1` and the heartbeats (a platform table, no workspace), so a stuck
// product pool cannot hide a reachable database.
const OWN_POOL_ALLOWED = new Set(["app/api/health/route.ts"]);

test("no Web file opens its own Postgres pool (except the health probe's SELECT 1)", () => {
  const offenders = webFiles.filter(
    (f) => !f.endsWith("web-data.ts") && !OWN_POOL_ALLOWED.has(rel(ROOT, f)) && /\bcreatePgClient\s*\(|new\s+\w*\.?Pool\s*\(/.test(readFileSync(f, "utf8")),
  );
  assert.deepEqual(offenders.map((f) => rel(ROOT, f)), []);
});

test("the unscoped pool client reaches only the public-token resolver", () => {
  const src = readFileSync(join(ROOT, "src", "web-data.ts"), "utf8");
  const uses = [...src.matchAll(/unscopedClient\(\)/g)].length;
  // One definition (`const unscopedClient = async () => ...` does not match the call form) and one call, in publicDeps.
  assert.equal(uses, 1, "unscopedClient() is called once");
  const call = src.slice(src.indexOf("await unscopedClient()") - 400, src.indexOf("await unscopedClient()") + 400);
  assert.match(call, /export async function publicDeps/);
  const after = src.slice(src.indexOf("await unscopedClient()"));
  const body = after.slice(0, after.indexOf("\n}\n"));
  // Inside publicDeps the unscoped client is handed only to createPgPublicResolver.
  const handed = [...body.matchAll(/\(\s*client\s*[,)]/g)].length;
  assert.equal(handed, 1, "the unscoped client is passed to one function");
  assert.match(body, /createPgPublicResolver\(client\)/);
});

test("dataClient() throws instead of handing out an unscoped client", async () => {
  const src = readFileSync(join(ROOT, "src", "web-data.ts"), "utf8");
  assert.match(src, /export const dataClient = \(\): never => \{\s*throw new Error/);
});

test("the transaction-bound client refuses a query outside a workspace scope", async () => {
  const pool = { connect: () => Promise.reject(new Error("not reached")) };
  const { client } = createPgTx(pool);
  await assert.rejects(client.query("SELECT 1"), /no transaction/);
});
