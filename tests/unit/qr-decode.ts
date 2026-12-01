// A small QR reader for tests only (task 15.1, AC-R2.2a). It reads an error-free module matrix the way a scanner does after
// it has found the grid: format bits, unmasking, the zigzag codeword order, block de-interleaving and byte-mode data. It is
// written from the QR standard (ISO/IEC 18004) and shares no code with the encoder, so a round trip checks the encoder.
// Limits: versions 1 to 10, error correction level M, byte mode, no error correction (the matrix comes straight from the
// encoder, so there are no damaged modules to repair).

/** Reed-Solomon blocks for level M, versions 1 to 10: [block count, total codewords, data codewords] groups. */
const RS_BLOCKS_M: Record<number, [number, number, number][]> = {
  1: [[1, 26, 16]],
  2: [[1, 44, 28]],
  3: [[1, 70, 44]],
  4: [[2, 50, 32]],
  5: [[2, 67, 43]],
  6: [[4, 43, 27]],
  7: [[4, 49, 31]],
  8: [[2, 60, 38], [2, 61, 39]],
  9: [[3, 58, 36], [2, 59, 37]],
  10: [[4, 69, 43], [1, 70, 44]],
};

/** Alignment pattern centre coordinates per version. */
const ALIGN: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

const MASKS: ((i: number, j: number) => boolean)[] = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (_i, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0,
];

/** BCH(15,5) format codeword for 5 data bits, before the fixed XOR mask. */
function formatBch(data: number): number {
  let d = data << 10;
  const g = 0b10100110111;
  for (let bit = 14; bit >= 10; bit--) if (d & (1 << bit)) d ^= g << (bit - 10);
  return (data << 10) | d;
}

export interface QrRead {
  version: number;
  ecLevel: "L" | "M" | "Q" | "H";
  mask: number;
  text: string;
}

export function readQr(m: boolean[][]): QrRead {
  const size = m.length;
  if (m.some((row) => row.length !== size)) throw new Error("matrix is not square");
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 10) throw new Error(`unsupported size ${size}`);

  // Format information: 15 bits read down column 8 next to the top-left finder, and again across row 8 on the right/bottom.
  const at = (r: number, c: number) => (m[r]![c] ? 1 : 0);
  let fmtA = 0;
  let fmtB = 0;
  for (let i = 0; i < 15; i++) {
    const r = i < 6 ? i : i < 8 ? i + 1 : size - 15 + i;
    fmtA |= at(r, 8) << i;
    const c = i < 8 ? size - i - 1 : i < 9 ? 15 - i : 14 - i;
    fmtB |= at(8, c) << i;
  }
  if (fmtA !== fmtB) throw new Error("the two copies of the format information differ");
  const fmt = fmtA ^ 0b101010000010010;
  if (formatBch(fmt >> 10) !== fmt) throw new Error("format information fails its BCH check");
  const ecLevel = (["M", "L", "H", "Q"] as const)[(fmt >> 13) & 3]!;
  const mask = (fmt >> 10) & 7;
  if (ecLevel !== "M") throw new Error(`reader supports level M only, got ${ecLevel}`);
  if (!m[size - 8]![8]) throw new Error("dark module missing");

  // Function patterns that carry no data.
  const fn: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (r0: number, c0: number, h: number, w: number) => {
    for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) if (r >= 0 && c >= 0 && r < size && c < size) fn[r]![c] = true;
  };
  mark(0, 0, 9, 9); // top-left finder, separator and format bits
  mark(0, size - 8, 9, 8); // top-right finder, separator and format bits
  mark(size - 8, 0, 8, 9); // bottom-left finder, separator, format bits and the dark module
  mark(6, 0, 1, size); // timing row
  mark(0, 6, size, 1); // timing column
  const centres = ALIGN[version]!;
  for (const r of centres)
    for (const c of centres) {
      const onFinder = (r === 6 && c === 6) || (r === 6 && c === centres[centres.length - 1]) || (c === 6 && r === centres[centres.length - 1]);
      if (!onFinder) mark(r - 2, c - 2, 5, 5);
    }
  if (version >= 7) {
    mark(0, size - 11, 6, 3);
    mark(size - 11, 0, 3, 6);
  }

  // Zigzag: two-column strips from the right, alternately upwards and downwards, skipping the timing column.
  const bits: number[] = [];
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col = 5;
    for (let k = 0; k < size; k++) {
      const r = upward ? size - 1 - k : k;
      for (const c of [col, col - 1]) {
        if (fn[r]![c]) continue;
        bits.push(at(r, c) ^ (MASKS[mask]!(r, c) ? 1 : 0));
      }
    }
    upward = !upward;
  }
  const codewords: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) codewords.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  // De-interleave the data codewords: one from each block in turn; short blocks drop out when they are full.
  const dataLens = RS_BLOCKS_M[version]!.flatMap(([count, , data]) => new Array<number>(count).fill(data));
  const blocks: number[][] = dataLens.map(() => []);
  let p = 0;
  for (let i = 0; i < Math.max(...dataLens); i++)
    for (let b = 0; b < blocks.length; b++) if (i < dataLens[b]!) blocks[b]!.push(codewords[p++]!);
  const data = blocks.flat();

  // Byte mode: mode 0100, an 8-bit count (16-bit from version 10), then the bytes.
  let bit = 0;
  const take = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++, bit++) v = (v << 1) | ((data[bit >> 3]! >> (7 - (bit & 7))) & 1);
    return v;
  };
  const mode = take(4);
  if (mode !== 0b0100) throw new Error(`expected byte mode, got mode ${mode}`);
  const count = take(version < 10 ? 8 : 16);
  const bytes = Uint8Array.from({ length: count }, () => take(8));
  if (bit + 4 <= data.length * 8 && take(4) !== 0) throw new Error("terminator missing");
  return { version, ecLevel, mask, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
}
