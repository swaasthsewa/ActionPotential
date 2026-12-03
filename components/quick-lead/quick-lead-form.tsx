// The quick lead form (CR-02 W2-C4; CR2-R20.1, CR2-R20.3): one real POST to /api/people/new, shared by the drawer
// (quick-lead.tsx) and the page without script (app/people/new/page.tsx). No hooks and no handlers, so a server page can render
// it as it is; the drawer adds its behaviour around it. Name comes first and Enter in any one-line field submits: a lead takes
// a name, a phone, Enter. Labels are visible; the hints are tied to their fields with aria-describedby.
import { CONSENT_OPTIONS, DEFAULT_CONSENT, FIELD_WORDS, QUICK_LEAD_FIELDS as F, QUICK_LEAD_LIMITS as L, QUICK_LEAD_ROUTE } from "../../src/views/people-new.ts";
import { quickLeadIds } from "./quick-lead-model.ts";

export interface QuickLeadFormProps {
  /** Keeps the ids of two forms on one page apart. */
  idPrefix: string;
  /** The event whose booth QR the result shows for "Ask them to scan the booth QR". */
  eventId?: string | null;
  /** The page form focuses the name itself; the drawer focuses it when it opens. */
  autoFocus?: boolean;
}

export function QuickLeadForm({ idPrefix, eventId, autoFocus }: QuickLeadFormProps) {
  const id = quickLeadIds(idPrefix);
  return (
    <form method="post" action={QUICK_LEAD_ROUTE} className="quick-lead-form">
      {eventId ? <input type="hidden" name={F.event} value={eventId} /> : null}
      <div className="field">
        <label htmlFor={id.name}>{FIELD_WORDS.name}</label>
        <input id={id.name} name={F.name} required maxLength={L.name} autoComplete="off" autoFocus={autoFocus} />
      </div>
      <p id={id.contactHint} className="small muted quick-lead-hint">
        {FIELD_WORDS.contactHint}
      </p>
      <div className="quick-lead-pair">
        <div className="field">
          <label htmlFor={id.phone}>{FIELD_WORDS.phone}</label>
          <input id={id.phone} name={F.phone} type="tel" inputMode="tel" maxLength={L.phone} autoComplete="off" aria-describedby={id.contactHint} />
        </div>
        <div className="field">
          <label htmlFor={id.email}>{FIELD_WORDS.email}</label>
          <input id={id.email} name={F.email} type="email" maxLength={L.email} autoComplete="off" aria-describedby={id.contactHint} />
        </div>
      </div>
      <div className="quick-lead-pair">
        <div className="field">
          <label htmlFor={id.organisation}>
            {FIELD_WORDS.organisation} <span className="small muted">({FIELD_WORDS.optional})</span>
          </label>
          <input id={id.organisation} name={F.organisation} maxLength={L.organisation} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor={id.quote}>{FIELD_WORDS.quote}</label>
          <input id={id.quote} name={F.quote} inputMode="decimal" maxLength={L.quote} autoComplete="off" aria-describedby={id.quoteHint} />
          <p id={id.quoteHint} className="small muted quick-lead-hint">
            {FIELD_WORDS.quoteHint}
          </p>
        </div>
      </div>
      <div className="field">
        <label htmlFor={id.note}>
          {FIELD_WORDS.note} <span className="small muted">({FIELD_WORDS.optional})</span>
        </label>
        <textarea id={id.note} name={F.note} rows={2} maxLength={L.note} />
      </div>
      <fieldset className="quick-lead-consent">
        <legend>{FIELD_WORDS.consent}</legend>
        {CONSENT_OPTIONS.map((o) => (
          <div key={o.value} className="quick-lead-radio">
            <input type="radio" id={`${id.consent}-${o.value}`} name={F.consent} value={o.value} defaultChecked={o.value === DEFAULT_CONSENT} aria-describedby={`${id.consent}-${o.value}-hint`} />
            <label htmlFor={`${id.consent}-${o.value}`}>{o.label}</label>
            <p id={`${id.consent}-${o.value}-hint`} className="small muted quick-lead-hint">
              {o.hint}
            </p>
          </div>
        ))}
      </fieldset>
      <div className="quick-lead-check">
        <input type="checkbox" id={id.draft} name={F.draft} value="1" aria-describedby={id.draftHint} />
        <label htmlFor={id.draft}>{FIELD_WORDS.draft}</label>
        <p id={id.draftHint} className="small muted quick-lead-hint">
          {FIELD_WORDS.draftHint}
        </p>
      </div>
      <button type="submit" className="btn primary quick-lead-submit">
        {FIELD_WORDS.submit}
      </button>
    </form>
  );
}
