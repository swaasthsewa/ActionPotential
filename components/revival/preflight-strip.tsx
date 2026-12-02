"use client";
// The revive preflight strip (CR-01 task 28.3; CR1-R36.5, CR1-R2.4, page spec D4 "Preflight strip"). One pill per check of
// reviveChecks, in the gate's order: a tick on leaf for a pass, a cross on coral for a failure, a ring on plum for the two
// checks that run once a draft is written. Each pill is described by its reason, which is also shown under it, so colour and
// shape are never the only signal. No hooks: the revive form island renders it for the channel chosen. A client module because
// autopsy-card.tsx (a server component) also draws CheckMark: an <svg> drawn by a server component can have its children
// streamed in later inside an inline-styled `<svg style="display:none">`, which the CSP refuses (no-inline-style.test.ts).
import type { CheckState, PreflightView } from "../../src/views/deal-autopsy.ts";

const TINT: Record<CheckState, string> = { pass: "leaf", fail: "coral", pending: "plum" };
const CHANNEL_WORDS: Record<string, string> = { whatsapp: "WhatsApp", email: "email" };

/** The tick, the cross or the ring. Decorative: the pill's words carry the meaning. */
export function CheckMark({ state }: { state: CheckState }) {
  return (
    <svg className="check-mark" aria-hidden="true" focusable="false" viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
      {state === "pass" ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : state === "fail" ? <path d="M7 7l10 10M17 7L7 17" /> : <circle cx={12} cy={12} r={6.5} />}
    </svg>
  );
}

export function PreflightStrip({ view, idPrefix }: { view: PreflightView; idPrefix: string }) {
  const headingId = `${idPrefix}-preflight`;
  return (
    <section className="preflight" aria-labelledby={headingId} data-channel={view.channel}>
      <h3 id={headingId} className="preflight-title">
        Preflight checks for {CHANNEL_WORDS[view.channel] ?? view.channel}
      </h3>
      <ul className="preflight-grid">
        {view.items.map((i) => {
          const reasonId = `${idPrefix}-${view.channel}-${i.id}`;
          return (
            <li key={i.id} className={`preflight-item ${i.state}`} data-check={i.id} data-state={i.state}>
              <span className={`pill ${TINT[i.state]} preflight-pill`} aria-describedby={reasonId}>
                <CheckMark state={i.state} />
                {i.label}
              </span>
              <span id={reasonId} className="small preflight-reason">
                {i.reason}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
