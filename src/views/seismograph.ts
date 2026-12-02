// The silence seismograph of the Deal_Autopsy card (CR-01 task 28.1; CR1-R36.2; page spec D4 "Silence seismograph"). Pure: no
// I/O, no React, no clock (the caller passes the Clock's `now`). It turns a deal's real interaction dates into an SVG model in a
// 680 x 96 viewBox:
//   - x runs from the first touch (x 16) to now (x 535); the resurrection arc then runs on to the spark dot at x 652;
//   - a spike per interaction: inbound up to y 18 to 28, outbound down to y 76, meetings and booth visits taller (up to y 8);
//   - a flat line at the y 68 baseline from the last touch to x 535, the quiet period, labelled "n days quiet" in its middle;
//   - the quote marker at the interaction that holds the quote;
//   - a text label for role="img", for example "Activity from 4 May to 4 Aug, then 120 days with no reply".
import { DEFAULT_UTC_OFFSET_MINUTES } from "../modules/next-action/step.ts";
import { dayLabel, localDay } from "./day-label.ts";

export const SEISMO_WIDTH = 680;
export const SEISMO_HEIGHT = 96;
export const SEISMO_VIEWBOX = `0 0 ${SEISMO_WIDTH} ${SEISMO_HEIGHT}`;
export const BASELINE_Y = 68;
/** x of the first touch. */
export const START_X = 16;
/** x of now: the end of the quiet line and the start of the resurrection arc. */
export const NOW_X = 535;
export const RESURRECTION_ARC = "M 535,68 Q 595,12 652,48";
export const SPARK = { x: 652, y: 48, r: 6 } as const;
export const SPARK_LABEL = "A respectful way back in";
/** The spark label is right-aligned under the arc (text-anchor end). */
export const SPARK_LABEL_AT = { x: 672, y: 84 } as const;
export const QUIET_LABEL_Y = 56;
export const QUOTE_LABEL_Y = 11;
const SPIKE_HALF_WIDTH = 4;
const INBOUND_PEAKS = [18, 23, 28] as const;
const OUTBOUND_DIP = 76;
const MEETING_PEAK = 8;
const DAY_MS = 86_400_000;
/** The quote label is centred on its marker but kept inside the chart. */
const QUOTE_LABEL_MIN_X = 56;
const QUOTE_LABEL_MAX_X = 480;

export interface SeismoInteraction {
  id: string;
  /** ISO time (interactions.occurred_at). */
  at: string;
  /** interactions.direction: inbound, outbound, met (a booth visit), mention (only named in a message; not drawn). */
  direction: string;
  /** interactions.channel: email, whatsapp, meeting, capture, event. */
  channel: string;
}

export interface SeismoQuote {
  /** The interaction that holds the quote, when one does. */
  interactionId: string | null;
  /** When the quote was made; null when no date is on record (the marker is then left out). */
  at: string | null;
  /** The marker's label, for example "Quoted ₹2,00,000". */
  label: string;
}

export interface SeismographInput {
  interactions: readonly SeismoInteraction[];
  quote: SeismoQuote | null;
  now: Date;
  /** The deal's own last activity, used for the quiet days when no interaction is on record. */
  quietSince?: string | null;
  /** The workspace's UTC offset in minutes, for the dates in the label. Defaults to India time. */
  offsetMinutes?: number;
}

export type SpikeKind = "inbound" | "outbound" | "meeting";

export interface SeismoSpike {
  id: string;
  x: number;
  y: number;
  kind: SpikeKind;
}

export interface SeismographModel {
  viewBox: string;
  width: number;
  height: number;
  baselineY: number;
  /** The SVG polyline `points` of the activity line, ending on the baseline at x 535. */
  points: string;
  spikes: SeismoSpike[];
  /** Where the quiet line starts (the last touch, or the first x when there is none). */
  quietFromX: number;
  quietToX: number;
  arc: string;
  spark: { x: number; y: number; r: number; label: string; labelX: number; labelY: number };
  /** The sun marker and its label, or null when there is no quote or it has no date. */
  quote: { x: number; y: number; label: string; labelX: number; labelY: number } | null;
  /** "n days quiet", centred on the quiet line; null when the quiet period cannot be measured. */
  quiet: { text: string; x: number; y: number } | null;
  /** Whole days since the last touch (0 when none can be read). */
  daysQuiet: number;
  /** The text alternative for role="img". */
  label: string;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const time = (iso: string | null | undefined): number => (iso ? new Date(iso).getTime() : Number.NaN);

export function spikeKind(i: Pick<SeismoInteraction, "direction" | "channel">): SpikeKind | null {
  if (i.direction === "mention") return null;
  if (i.channel === "meeting" || i.direction === "met") return "meeting";
  return i.direction === "outbound" ? "outbound" : "inbound";
}

/** "1 day quiet", "120 days quiet". */
export const quietText = (days: number): string => `${days} ${days === 1 ? "day" : "days"} quiet`;

const nowYearOf = (now: Date, offsetMinutes: number): string => (localDay(now.toISOString(), offsetMinutes) ?? "").slice(0, 4);

/** "4 May" in the workspace's time zone, with the year when it is not the year of `now`. */
function shortDay(t: number, nowYear: string, offsetMinutes: number): string {
  const ymd = localDay(new Date(t).toISOString(), offsetMinutes) ?? "";
  const full = dayLabel(ymd);
  return ymd.slice(0, 4) === nowYear ? full.replace(/ \d{4}$/, "") : full;
}

/** The text alternative: what the line shows, in one sentence. */
export function seismographLabel(firstAt: number | null, lastAt: number | null, daysQuiet: number, now: Date, offsetMinutes: number, quote: string | null): string {
  const nowYear = nowYearOf(now, offsetMinutes);
  const quiet = `${daysQuiet} ${daysQuiet === 1 ? "day" : "days"} with no reply`;
  let text: string;
  if (firstAt === null || lastAt === null) text = daysQuiet > 0 ? `No messages or meetings on record, and ${quiet}` : "No messages or meetings on record";
  else if (shortDay(firstAt, nowYear, offsetMinutes) === shortDay(lastAt, nowYear, offsetMinutes)) text = `One day of activity on ${shortDay(lastAt, nowYear, offsetMinutes)}, then ${quiet}`;
  else text = `Activity from ${shortDay(firstAt, nowYear, offsetMinutes)} to ${shortDay(lastAt, nowYear, offsetMinutes)}, then ${quiet}`;
  return quote ? `${text}. ${quote}.` : text;
}

/** The SVG model of the seismograph (CR1-R36.2). Unreadable dates are left out; times after `now` are drawn at now. */
export function seismograph(input: SeismographInput): SeismographModel {
  const offset = input.offsetMinutes ?? DEFAULT_UTC_OFFSET_MINUTES;
  const nowMs = input.now.getTime();
  const drawn = input.interactions
    .map((i) => ({ i, kind: spikeKind(i), t: Math.min(time(i.at), nowMs) }))
    .filter((d): d is { i: SeismoInteraction; kind: SpikeKind; t: number } => d.kind !== null && !Number.isNaN(d.t))
    .sort((a, b) => a.t - b.t || a.i.id.localeCompare(b.i.id));

  const firstAt = drawn.length > 0 ? drawn[0].t : null;
  const lastAt = drawn.length > 0 ? drawn[drawn.length - 1].t : null;
  // The time axis: first touch to now, at least one day wide so a single touch today still has a place.
  const t0 = firstAt ?? nowMs;
  const span = Math.max(nowMs - t0, DAY_MS);
  const xOf = (t: number): number => round1(START_X + ((t - t0) / span) * (NOW_X - START_X));

  const spikes: SeismoSpike[] = [];
  const pts: [number, number][] = [[START_X - SPIKE_HALF_WIDTH, BASELINE_Y]];
  let inbound = 0;
  for (const d of drawn) {
    const x = xOf(d.t);
    const y = d.kind === "meeting" ? MEETING_PEAK : d.kind === "outbound" ? OUTBOUND_DIP : INBOUND_PEAKS[inbound++ % INBOUND_PEAKS.length];
    spikes.push({ id: d.i.id, x, y, kind: d.kind });
    // Spikes close together share their feet, so the line never runs backwards.
    const prevX = pts[pts.length - 1][0];
    const left = Math.max(prevX, round1(x - SPIKE_HALF_WIDTH));
    pts.push([left, BASELINE_Y], [Math.max(left, x), y], [Math.max(left, round1(x + SPIKE_HALF_WIDTH)), BASELINE_Y]);
  }
  const quietFromX = lastAt === null ? START_X : Math.min(NOW_X, round1(xOf(lastAt) + SPIKE_HALF_WIDTH));
  pts.push([NOW_X, BASELINE_Y]);
  const points = pts.map(([x, y]) => `${x},${y}`).join(" ");

  const since = lastAt ?? time(input.quietSince);
  const daysQuiet = Number.isNaN(since) ? 0 : Math.max(0, Math.floor((nowMs - since) / DAY_MS));
  const measurable = !Number.isNaN(since);
  const quiet = measurable ? { text: quietText(daysQuiet), x: round1((quietFromX + NOW_X) / 2), y: QUIET_LABEL_Y } : null;

  // The marker sits at the interaction holding the quote; failing that, at the quote's own date. No date: no marker.
  let quote: SeismographModel["quote"] = null;
  let quoteSentence: string | null = null;
  if (input.quote) {
    const held = input.quote.interactionId ? drawn.find((d) => d.i.id === input.quote?.interactionId) : undefined;
    const qt = held ? held.t : Math.min(time(input.quote.at), nowMs);
    if (Number.isNaN(qt)) {
      quoteSentence = `${input.quote.label}, date not on record`;
    } else {
      const x = xOf(Math.max(qt, t0));
      quote = { x, y: BASELINE_Y, label: input.quote.label, labelX: Math.min(QUOTE_LABEL_MAX_X, Math.max(QUOTE_LABEL_MIN_X, x)), labelY: QUOTE_LABEL_Y };
      quoteSentence = `${input.quote.label} on ${shortDay(qt, nowYearOf(input.now, offset), offset)}`;
    }
  }

  return {
    viewBox: SEISMO_VIEWBOX,
    width: SEISMO_WIDTH,
    height: SEISMO_HEIGHT,
    baselineY: BASELINE_Y,
    points,
    spikes,
    quietFromX,
    quietToX: NOW_X,
    arc: RESURRECTION_ARC,
    spark: { ...SPARK, label: SPARK_LABEL, labelX: SPARK_LABEL_AT.x, labelY: SPARK_LABEL_AT.y },
    quote,
    quiet,
    daysQuiet,
    label: seismographLabel(firstAt, lastAt, daysQuiet, input.now, offset, quoteSentence),
  };
}
