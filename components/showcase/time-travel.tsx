"use client";
// Time travel pills for a demo copy (CR-02 W2-K4; CR2-R31.1, WIN-04): "+14 days", "+30 days" and "Reset", each a plain form
// that posts to /api/demo/clock, so they work without script. Rendered on /demo inside a demo copy, and by the Judge Mode
// panel (components/shell/judge-tour.tsx, mode "copy") on every page of a copy. With script, `back` is the page the pill was
// pressed on, and the sentence after a press comes from the route's `?clock=` or `?clock_error=` (clockNotice); without it
// the route goes back to Today. `offset`, when the server knows it, gives the sentence before any press; `titled` false
// leaves out the "Time travel" line where a heading already names the group.
import { useEffect, useState } from "react";
import { clockNotice, clockSentence, DEMO_CLOCK_LABELS, DEMO_CLOCK_MOVES } from "../../src/modules/demo/clock.ts";
import "../../styles/pages/demo.css";

export function TimeTravelPills({ offset, back, titled = true }: { offset?: number; back?: string; titled?: boolean }) {
  const [path, setPath] = useState(back ?? "/");
  const [notice, setNotice] = useState<{ tone: "done" | "error"; text: string } | null>(typeof offset === "number" ? { tone: "done", text: clockSentence(offset) } : null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (!back) setPath(window.location.pathname);
    const n = clockNotice(q.get("clock"), q.get("clock_error"));
    if (n) setNotice(n);
  }, [back]);

  return (
    <div className="demo-clock" role="group" aria-label="Time travel">
      {titled ? <p className="demo-clock-title">Time travel</p> : null}
      <ul className="demo-clock-pills">
        {DEMO_CLOCK_MOVES.map((m) => (
          <li key={m}>
            <form method="post" action="/api/demo/clock">
              <input type="hidden" name="move" value={m} />
              <input type="hidden" name="back" value={path} />
              <button type="submit" className="demo-clock-pill">
                {DEMO_CLOCK_LABELS[m]}
              </button>
            </form>
          </li>
        ))}
      </ul>
      <p className={notice?.tone === "error" ? "demo-clock-note error" : "demo-clock-note"} role="status">
        {notice?.text ?? "Move this demo copy's clock ahead to see reminders fall due and deals go quiet."}
      </p>
    </div>
  );
}
