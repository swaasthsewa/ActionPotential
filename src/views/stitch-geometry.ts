// Geometry of the Stitch_Board SVG (CR-01 task 25.1, CR1-R33.2; Addendum 15.14 D3 "Centre: the SVG"). Pure: no I/O, no React.
// The SVG is fixed at a 460 x 150 viewBox: one vein per source from the left edge (x 10) to the hub at (230, 75), r 24, then
// one output axon from the hub's right edge (254, 75) through the Consent Gate synapse at (350, 75), r 14, to x 445. Colours
// are classes (styles/pages/person.css and styles/motion.css), never fill or stroke attributes, so every theme applies.

export const VIEWBOX = { width: 460, height: 150 } as const;
export const HUB = { cx: 230, cy: 75, r: 24 } as const;
export const SYNAPSE = { cx: 350, cy: 75, r: 14 } as const;
/** The synapse label sits above the circle. */
export const SYNAPSE_LABEL = { x: 350, y: 52 } as const;
export const VEIN_START_X = 10;
export const VEIN_TOP = 18;
export const VEIN_BOTTOM = 132;
export const MAX_SOURCES = 4;
/** One vein per source kind (card, WhatsApp, mailbox, booth receipt); more would not fit the 150-unit height. */
export const AXON_PATH = "M 254,75 C 310,75 350,75 445,75";

/** The four veins of the approved design, used as they are when there are four sources. */
const FOUR_SOURCE_Y = [18, 55, 95, 132] as const;

export interface Vein {
  /** Where the vein leaves the left edge. */
  y: number;
  /** The SVG path from the source to the hub. */
  d: string;
}

/**
 * The y of each vein, spaced evenly between y 18 and y 132: one source in the middle, two at the top and bottom, and the
 * approved design's curves for four. Outside 1 to 4 the count is clamped, and zero sources give no veins.
 */
export function veinYs(count: number): number[] {
  const n = Math.max(0, Math.min(MAX_SOURCES, Math.floor(Number.isFinite(count) ? count : 0)));
  if (n === 0) return [];
  if (n === 1) return [HUB.cy];
  if (n === MAX_SOURCES) return [...FOUR_SOURCE_Y];
  const step = (VEIN_BOTTOM - VEIN_TOP) / (n - 1);
  return Array.from({ length: n }, (_, i) => Math.round(VEIN_TOP + i * step));
}

/**
 * A cubic curve that leaves the source level and meets the hub level. The outer veins (more than 40 units from the hub's
 * level) bend from x 140, the inner ones from x 150, as in the approved design.
 */
export function veinPath(y: number): string {
  const c2x = Math.abs(y - HUB.cy) > 40 ? 140 : 150;
  return `M ${VEIN_START_X},${y} C 120,${y} ${c2x},${HUB.cy} ${HUB.cx},${HUB.cy}`;
}

export function veins(count: number): Vein[] {
  return veinYs(count).map((y) => ({ y, d: veinPath(y) }));
}

/** Up to two letters from the name, for the hub: "Priya Nair" gives "PN", "Asha" gives "AS"; nothing usable gives "?". */
export function initials(name: string | null | undefined): string {
  const words = (name ?? "")
    .normalize("NFKC")
    .split(/[\s.,'’-]+/)
    .map((w) => [...w].filter((ch) => /\p{L}|\p{N}/u.test(ch)).join(""))
    .filter(Boolean);
  if (words.length === 0) return "?";
  const first = [...words[0]!];
  if (words.length === 1) return first.slice(0, 2).join("").toUpperCase();
  return `${first[0]}${[...words[words.length - 1]!][0]}`.toUpperCase();
}
