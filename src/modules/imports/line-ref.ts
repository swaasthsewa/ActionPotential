// Where each line of a chat window came from in the export (CR-01 task 25.1, CR1-R33.2, AC-R34.13). Pure.
// A chat window's text joins its messages one per line (continuation lines kept), so the export's own line numbers would be
// lost. source_items.raw_ref keeps them as `lines:` and a run-length list with one entry per text line, for example
// `lines:12-15,18,20-21`. The Person page reads it back to say "WhatsApp export, line 412" for a quote.

export const LINE_REF_PREFIX = "lines:";
/** A window holds about 150 messages; a longer list is not a line ref this module wrote. */
const MAX_LINES = 5000;

/** `lines:` plus runs of consecutive numbers. Empty input gives null. */
export function encodeLineRef(lines: readonly number[]): string | null {
  if (lines.length === 0) return null;
  const runs: string[] = [];
  let start = lines[0]!;
  let prev = start;
  const flush = () => runs.push(start === prev ? String(start) : `${start}-${prev}`);
  for (const n of lines.slice(1)) {
    if (n === prev + 1) {
      prev = n;
      continue;
    }
    flush();
    start = n;
    prev = n;
  }
  flush();
  return `${LINE_REF_PREFIX}${runs.join(",")}`;
}

/** The line numbers back, one per text line, or null for anything that is not a well-formed line ref. */
export function decodeLineRef(ref: string | null | undefined): number[] | null {
  if (typeof ref !== "string" || !ref.startsWith(LINE_REF_PREFIX)) return null;
  const body = ref.slice(LINE_REF_PREFIX.length);
  if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(body)) return null;
  const out: number[] = [];
  for (const run of body.split(",")) {
    const [a, b] = run.split("-").map(Number) as [number, number | undefined];
    const end = b ?? a;
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(end) || end < a || out.length + (end - a + 1) > MAX_LINES) return null;
    for (let n = a; n <= end; n++) out.push(n);
  }
  return out;
}

/**
 * The export line of a quote inside a window's text: the line holding the quote's first line. Null when the quote is not in
 * the text, or the ref does not have one number per text line.
 */
export function lineOfQuote(text: string, ref: string | null | undefined, quote: string): number | null {
  const lines = decodeLineRef(ref);
  const first = quote.split("\n")[0]?.trim() ?? "";
  if (!lines || first === "") return null;
  const textLines = text.split("\n");
  if (textLines.length !== lines.length) return null;
  const at = textLines.findIndex((l) => l.includes(first));
  return at < 0 ? null : (lines[at] ?? null);
}
