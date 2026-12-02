// Repository-relative paths in the forward-slash form the tests compare against, on Windows as on Linux and macOS.
// path.relative() and path.join() use "\" on Windows, so "styles\base.css" would never equal "styles/base.css".
import { relative, sep } from "node:path";

/** A path with every platform separator turned into "/". */
export const toPosix = (p: string): string => (sep === "/" ? p : p.split(sep).join("/"));

/** `relative(root, file)` in forward-slash form. */
export const rel = (root: string, file: string): string => toPosix(relative(root, file));
