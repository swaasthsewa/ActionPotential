// Time travel in demo copies (CR-02 W2-K4; CR2-R31.1, CR2-R31.2, CR2-P11; WIN-04, original task 43). Pure: no I/O.
// The judge bar's pills move a demo copy's Clock by setting workspaces.clock_offset_days: "+14 days" and "+30 days" add to the
// offset, "Reset" sets it back to 0. Every reader of the Clock (now(ctx) in src/platform/clock) already adds the offset, so
// Today, Revival and Reminders move with it. The offset never goes past MAX_DEMO_OFFSET_DAYS (120): far enough for the seed's
// stalled deals and every reminder rule, and short of the copy's 24-hour life mattering (the expiry is real time, not the
// copy's Clock). The only writer is setDemoClockOffset (clock-pg.ts); outside a live demo copy the move is refused with fixed
// words. Migration 0045 (W3-L6) adds a trigger that lets ap_app change clock_offset_days only while the transaction-local
// setting DEMO_ACTION_SETTING holds DEMO_CLOCK_ACTION, which only setDemoClockOffset sets, and only on a live demo copy.

export const DEMO_CLOCK_MOVES = ["plus_14", "plus_30", "reset"] as const;
export type DemoClockMove = (typeof DEMO_CLOCK_MOVES)[number];

/** The pills' words, in the order the judge bar shows them. */
export const DEMO_CLOCK_LABELS: Record<DemoClockMove, string> = { plus_14: "+14 days", plus_30: "+30 days", reset: "Reset" };

/** The furthest a demo copy's Clock may run ahead of real time, in days. */
export const MAX_DEMO_OFFSET_DAYS = 120;

/** The transaction-local setting the demo action sets before its update, and the value 0045's trigger allows. */
export const DEMO_ACTION_SETTING = "app.demo_action";
export const DEMO_CLOCK_ACTION = "demo_clock";

/** The audit action of each change. */
export const DEMO_CLOCK_AUDIT_ACTION = "demo.clock";

export type DemoClockRefusal = "not_demo" | "too_far" | "unknown";

/** Fixed words for each refusal. Nothing from the request is ever shown. */
export const DEMO_CLOCK_WORDS: Record<DemoClockRefusal, string> = {
  not_demo: "Time travel works only in a demo copy. Nothing was changed. Open the demo and pick a role to try it.",
  too_far: `The demo clock can run at most ${MAX_DEMO_OFFSET_DAYS} days ahead. Nothing was changed. Press Reset to start again from today.`,
  unknown: "That time travel step does not exist. Nothing was changed.",
};

export const isDemoClockMove = (v: unknown): v is DemoClockMove => typeof v === "string" && (DEMO_CLOCK_MOVES as readonly string[]).includes(v);

export type ClockPlan = { ok: true; offset: number } | { ok: false; code: DemoClockRefusal };

/** The offset a move leads to from `current`, or the refusal. A stored offset outside the bound is treated as 0 by Reset only. */
export function planClockMove(current: number, move: unknown): ClockPlan {
  if (!isDemoClockMove(move)) return { ok: false, code: "unknown" };
  if (move === "reset") return { ok: true, offset: 0 };
  const from = Number.isInteger(current) ? current : 0;
  const offset = from + (move === "plus_14" ? 14 : 30);
  if (offset > MAX_DEMO_OFFSET_DAYS || offset < 0) return { ok: false, code: "too_far" };
  return { ok: true, offset };
}

/** "The demo clock is at today." or "The demo clock is 44 days ahead." */
export function clockSentence(offset: number): string {
  if (!Number.isInteger(offset) || offset === 0) return "The demo clock is at today.";
  return `The demo clock is ${offset} ${offset === 1 ? "day" : "days"} ahead.`;
}

export const DEMO_CLOCK_FAILED = "Time travel could not finish. Nothing was changed. Try again.";

/**
 * What the pills say after a press, from the `clock` or `clock_error` value the route sent back: the new offset's sentence,
 * or the refusal's fixed words. Anything else says nothing.
 */
export function clockNotice(clock: string | null | undefined, clockError: string | null | undefined): { tone: "done" | "error"; text: string } | null {
  if (clockError === "failed") return { tone: "error", text: DEMO_CLOCK_FAILED };
  if (clockError && Object.hasOwn(DEMO_CLOCK_WORDS, clockError)) return { tone: "error", text: DEMO_CLOCK_WORDS[clockError as DemoClockRefusal] };
  if (typeof clock === "string" && /^\d{1,3}$/.test(clock) && Number(clock) <= MAX_DEMO_OFFSET_DAYS) return { tone: "done", text: clockSentence(Number(clock)) };
  return null;
}

/**
 * Where the route goes back to: the same-site path the pill was pressed on, without its query or fragment, or Today. Only
 * letters, digits, "/", "-" and "_" pass, so it can never name another site.
 */
export function clockBackPath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 200) return "/";
  return /^\/(?!\/)[A-Za-z0-9/_-]*$/.test(raw) ? raw : "/";
}
