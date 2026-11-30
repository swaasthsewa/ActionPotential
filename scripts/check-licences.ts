// Licence gate (AC-R23.7, AC-R49.13). Fails on AGPL, GPL, LGPL, SSPL, BUSL, Commons Clause, unlicensed or proprietary.
// Usage: check-licences.ts [path/to/package-lock.json | deps.json]
// deps.json is an array of { "name": string, "license"?: string }.
import { existsSync, readFileSync } from "node:fs";
import { isMain } from "./lib/files.ts";

export interface Dep {
  name: string;
  license?: string;
}

const BANNED = /\b(AGPL|GPL|LGPL|SSPL|BUSL|BSL-1|Commons[- ]Clause|proprietary|UNLICENSED|UNLICENCED)/i;

function altOk(alt: string): boolean {
  const parts = alt.replace(/[()]/g, " ").split(/\s+AND\s+/i);
  return parts.every((p) => p.trim() !== "" && !BANNED.test(p) && !/^SEE LICEN[CS]E/i.test(p.trim()));
}

/** An SPDX OR-expression passes when at least one alternative is allowed. */
export function licenceAllowed(licence: string | undefined): boolean {
  if (!licence || !licence.trim()) return false;
  return licence.split(/\s+OR\s+/i).some((alt) => altOk(alt));
}

// Next.js lists sharp as an optional dependency, and npm then installs the prebuilt libvips binaries, which are LGPL-3.0.
// The platform packages @img/sharp-<platform>-<arch> bundle libvips too (Apache-2.0 AND LGPL-3.0-or-later). This project
// never uses next/image, so none of them is shipped in the product. These are the only exemptions, limited to the named
// platforms; @img/sharp itself and any other package stay checked. See docs/decisions.md ("Sharp binaries in the licence gate").
const EXEMPT = /^@img\/sharp-(libvips-)?(linux|linuxmusl|darwin|win32|wasm32)(-[a-z0-9]+)?$/;

export function checkLicences(deps: Dep[]): Dep[] {
  return deps.filter((d) => !EXEMPT.test(d.name) && !licenceAllowed(d.license));
}

export function depsFromLock(lock: { packages?: Record<string, { license?: string | { type?: string } }> }): Dep[] {
  return Object.entries(lock.packages ?? {})
    .filter(([k]) => k !== "")
    .map(([k, v]) => ({ name: k.replace(/^.*node_modules\//, ""), license: typeof v.license === "string" ? v.license : v.license?.type }));
}

if (isMain(import.meta.url)) {
  const arg = process.argv.slice(2).filter((a) => a !== "--")[0] ?? "package-lock.json";
  if (!existsSync(arg)) {
    console.log(`check-licences: ${arg} not found, no dependency tree to check yet`);
    process.exit(0);
  }
  const data = JSON.parse(readFileSync(arg, "utf8"));
  const bad = checkLicences(Array.isArray(data) ? data : depsFromLock(data));
  for (const d of bad) console.error(`${d.name}: ${d.license ?? "no licence"}`);
  process.exit(bad.length ? 1 : 0);
}
