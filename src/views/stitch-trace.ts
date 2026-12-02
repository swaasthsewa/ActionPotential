// The Stitch_Board's trace sentence (CR1-R33.3), for the browser island. Type-only imports, so the island does not pull the
// server modules behind src/views/stitch.ts (identity, next-action and node:crypto) into the browser bundle.
import type { StitchView } from "./stitch.ts";

/** The plain sentence for the active fact, the clicked source, or the idle state. */
export function traceSentence(view: Pick<StitchView, "facts" | "idleTrace" | "sources">, factId: string | null, sourceId: string | null = null): string {
  const f = factId ? view.facts.find((x) => x.id === factId) : undefined;
  if (f) return f.trace;
  const s = sourceId ? view.sources.find((x) => x.id === sourceId) : undefined;
  if (s) {
    const n = view.facts.filter((x) => x.sourceId === s.id).length;
    return `${s.label}: ${n} ${n === 1 ? "fact" : "facts"} traced to this source`;
  }
  return view.idleTrace;
}
