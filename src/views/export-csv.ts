// The CSV writer of the owner's exports (CR-02 W2-H3; CR2-R28.1, CR2-P10; design "Exports and print pages"). Pure.
//   * RFC 4180: fields separated by commas, records by CRLF; a field holding a comma, a double quote, a CR or an LF is wrapped
//     in double quotes, and each double quote inside it is doubled. Every record has the header's number of fields.
//   * UTF-8 with a byte order mark first, so spreadsheet programs read ₹ and Indian names correctly.
//   * Formula injection: a cell that starts with =, +, -, @, a tab or a carriage return is prefixed with a single quote, so a
//     spreadsheet shows it as text and never runs it as a formula (CR2-P10). This includes phone numbers in +91 form.
export const BOM = "\uFEFF";
export const CRLF = "\r\n";
/** The characters a spreadsheet may read as the start of a formula. */
export const FORMULA_STARTS: readonly string[] = ["=", "+", "-", "@", "\t", "\r"];

export type Cell = string | number | boolean | null | undefined;

/** The cell as text, with the formula prefix when it needs one. null and undefined are empty. */
export function safeCell(v: Cell): string {
  const s = v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "yes" : "no") : String(v);
  return s.length > 0 && FORMULA_STARTS.includes(s[0] ?? "") ? `'${s}` : s;
}

/** RFC 4180 quoting of one already-safe field. */
export function quoteField(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvLine(cells: readonly Cell[]): string {
  return cells.map((c) => quoteField(safeCell(c))).join(",");
}

/** The whole file: BOM, the header, then one line per row, each ended by CRLF. Rows are padded or cut to the header's width. */
export function toCsv(header: readonly string[], rows: readonly (readonly Cell[])[]): string {
  const width = header.length;
  const lines = [csvLine(header), ...rows.map((r) => csvLine(Array.from({ length: width }, (_, i) => r[i])))];
  return `${BOM}${lines.join(CRLF)}${CRLF}`;
}
