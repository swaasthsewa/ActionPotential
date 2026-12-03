// The quick lead drawer's fixed ids and its small pure rules (CR-02 W2-C4; CR2-R20.1, CR2-R20.3). In a .ts file so the unit
// tests can load it. The words and fields live in src/views/people-new.ts.

/** The id of the drawer's opening button on a page. The command palette presses it when it is there (request to ZA and Z0). */
export const QUICK_LEAD_BUTTON_ID = "quick-lead-open";
/** The ids inside the drawer and the page form; `prefix` keeps two forms on one page apart. */
export const quickLeadIds = (prefix: string) => ({
  title: `${prefix}-title`,
  name: `${prefix}-name`,
  phone: `${prefix}-phone`,
  email: `${prefix}-email`,
  contactHint: `${prefix}-contact-hint`,
  organisation: `${prefix}-organisation`,
  quote: `${prefix}-quote`,
  quoteHint: `${prefix}-quote-hint`,
  note: `${prefix}-note`,
  consent: `${prefix}-consent`,
  draft: `${prefix}-draft`,
  draftHint: `${prefix}-draft-hint`,
});

/** Where the page without script lives; also every opener's link before script runs. */
export const QUICK_LEAD_FALLBACK = "/people/new";

/** The field whose text is regrouped the Indian way as focus leaves it. */
export const QUOTE_FIELD = "quote";
