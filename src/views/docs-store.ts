// Reads a Docs_Page file from docs/ (task 10.4). The name must come from DOC_PAGES in src/views/docs.ts; anything else is
// refused here as well, so a request path can never reach the file system.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DOC_PAGES } from "./docs.ts";

const ALLOWED = new Set(DOC_PAGES.map((p) => p.file));

export function readDocFile(file: string, root: string = join(process.cwd(), "docs")): string {
  if (!ALLOWED.has(file) || !/^[a-z0-9-]+\.md$/.test(file)) throw new Error("not a Docs_Page file");
  // The Docker image keeps the whole app, docs/ included; the comment stops Turbopack tracing the whole project for this dynamic read.
  return readFileSync(join(/* turbopackIgnore: true */ root, file), "utf8");
}
