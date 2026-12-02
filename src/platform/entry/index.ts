// Entry-point check (CR1-R9.1, AC-R17.2 to AC-R17.10, AC-R22.2): the one `isMain` every script and process entry uses.
// Comparing `new URL(import.meta.url).pathname` with `process.argv[1]` fails on Windows (`/C:/...` against `C:\...`), on
// paths with spaces (`%20` against a space) and through symlinks, and every such script then exits 0 without doing anything.
// This compares real, resolved file paths instead: case-insensitively on Windows, and with `.ts` added when argv[1] has no
// extension (`node --experimental-strip-types scripts/scan-secrets` runs scripts/scan-secrets.ts).
// Lives in src/ because app code (src/main-worker.ts, mcp/main.ts) cannot import from scripts/; scripts re-export it.
import { realpathSync } from "node:fs";
import { posix, win32 } from "node:path";
import { fileURLToPath } from "node:url";

export interface IsMainOptions {
  /** The path Node was started with. Defaults to `process.argv[1]`. */
  argv1?: string | undefined;
  /** Defaults to `process.platform`. Tests pass "win32" to check Windows paths on any host. */
  platform?: NodeJS.Platform;
  /** Defaults to `fs.realpathSync`. Throws for a path that does not exist. */
  realpath?: (path: string) => string;
}

/** The real path of `p`, or null when it cannot be resolved (missing file, or a foreign-platform path in a test). */
function real(p: string, realpath: (path: string) => string): string | null {
  try {
    return realpath(p);
  } catch {
    return null;
  }
}

/** True when the module whose `import.meta.url` is `metaUrl` is the file Node was started with. */
export function isMain(metaUrl: string, o: IsMainOptions = {}): boolean {
  const argv1 = "argv1" in o ? o.argv1 : process.argv[1];
  if (!argv1) return false;
  const windows = (o.platform ?? process.platform) === "win32";
  const path = windows ? win32 : posix;
  const realpath = o.realpath ?? realpathSync;
  let self: string;
  try {
    self = fileURLToPath(metaUrl, { windows });
  } catch {
    return false; // not a file: URL, so not a file Node can have been started with
  }
  // An argv[1] without an extension is the file itself when it exists, otherwise the .ts file next to it.
  const withTs = `${argv1}.ts`;
  const started = path.extname(argv1) === "" ? (real(argv1, realpath) ?? real(withTs, realpath) ?? withTs) : (real(argv1, realpath) ?? argv1);
  const a = path.resolve(real(self, realpath) ?? self);
  const b = path.resolve(started);
  return windows ? a.toLowerCase() === b.toLowerCase() : a === b;
}
