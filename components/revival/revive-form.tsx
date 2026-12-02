"use client";
// The why-now form of an autopsy card (CR-01 tasks 28.2 and 28.3; CR1-R36.3 to CR1-R36.5, page spec D4). It is a real form
// that posts to /api/revival/revive, so it works without script:
//   - the why-now chips are radio buttons styled as chips (fact chips first, one preselected; generic chips never);
//   - "Selected reason (editable)" starts with the preselected chip's reason. The hidden reasonDefault lets the server use a
//     newly chosen chip's reason when the box still holds the drawn text (resolveReason), which is how a chip choice works
//     without script;
//   - the channel select, the preflight strip of that channel, and "Update draft on the Approval Desk", disabled with the first
//     failing reason when a check fails.
// With script, choosing a chip fills the reason box and the strip follows the channel. The server checks everything again.
import { useRef, useState } from "react";
import type { Channel } from "../../src/modules/consent/types.ts";
import type { AutopsyFormView } from "../../src/views/deal-autopsy.ts";
import { PreflightStrip } from "./preflight-strip.tsx";
import { Simulated } from "../shell.tsx";

export function ReviveForm({ form, idPrefix }: { form: AutopsyFormView; idPrefix: string }) {
  const [channel, setChannel] = useState<Channel>(form.defaultChannel);
  const reason = useRef<HTMLInputElement>(null);
  const strip = form.preflight[channel];
  const ids = { chips: `${idPrefix}-chips`, reason: `${idPrefix}-reason`, hint: `${idPrefix}-reason-hint`, channel: `${idPrefix}-channel`, blocked: `${idPrefix}-blocked` };
  const facts = form.chips.filter((c) => c.fact && c.quote);

  return (
    <form method="post" action="/api/revival/revive" className="autopsy-form">
      <input type="hidden" name="opportunityId" value={form.opportunityId} />
      <input type="hidden" name="reasonDefault" value={form.reasonDefault} />
      <fieldset className="why-now" aria-describedby={facts.length > 0 ? `${ids.chips}-quotes` : undefined}>
        <legend className="field-label">Why get in touch now</legend>
        <div className="why-now-chips">
          {form.chips.map((c) => (
            <label key={c.id} className={`chip why-now-chip${c.fact ? " is-fact" : ""}`}>
              <input
                type="radio"
                className="why-now-radio"
                name="chip"
                value={c.id}
                defaultChecked={c.preselected}
                onChange={() => {
                  if (reason.current) reason.current.value = c.reason;
                }}
              />
              <span>{c.label}</span>
            </label>
          ))}
        </div>
        {facts.length > 0 ? (
          <ul id={`${ids.chips}-quotes`} className="why-now-quotes small">
            {facts.map((c) => (
              <li key={c.id}>
                <span className="why-now-quote-label">{c.label}:</span> <q>{c.quote}</q> {c.simulated ? <Simulated /> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </fieldset>

      <div className="field">
        <label htmlFor={ids.reason}>Selected reason (editable)</label>
        <input ref={reason} id={ids.reason} name="reasonNow" type="text" defaultValue={form.reasonDefault} maxLength={form.maxReasonChars} aria-describedby={ids.hint} />
        <p id={ids.hint} className="small muted">
          Choose a chip or write your own. A number in the reason must be in one of the quotes above.
        </p>
      </div>

      <div className="field autopsy-channel">
        <label htmlFor={ids.channel}>Channel</label>
        <select id={ids.channel} name="channel" defaultValue={form.defaultChannel} onChange={(e) => setChannel(e.currentTarget.value === "email" ? "email" : "whatsapp")}>
          {form.channels.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </div>

      <PreflightStrip view={strip} idPrefix={idPrefix} />

      <div className="autopsy-submit">
        <button type="submit" className="btn primary" disabled={strip.blocked} aria-describedby={strip.blocked ? ids.blocked : undefined}>
          {form.submitLabel}
        </button>
        {strip.blocked ? (
          <p id={ids.blocked} className="autopsy-blocked">
            {strip.firstFailure}
          </p>
        ) : null}
      </div>
    </form>
  );
}
