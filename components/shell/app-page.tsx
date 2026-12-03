// AppPage: the V1 page wrapper for the CR-02 shell migration (CR2-R2.8, CR2-R6.1; design "One shell"). Built by Z0 in W0-07;
// every page owner converts its pages in Wave 2. It renders the V1 chrome of /pipeline: `ap-wrap`, a header whose h1 holds
// the kicker and the page's title (so the heading names the page first, AC-R34.9), an optional lede, and an actions row.
// It also keeps the legacy `app-page` class on <main>, so a page's existing `.app-card`, `.app-list`, `.app-status` and
// `.app-button` content keeps its spacing and look (app/auth.css). Converting a page is a wrapper swap: replace
// `<main className="app-page"><h1>…</h1><p className="app-lede">…</p>` with `<AppPage kicker=… title=… lede=…>`, then
// clean up classes at leisure. A server component: no state, no script.
import type { ReactNode } from "react";
import { appPageClass } from "./app-page-model.ts";

export interface AppPageProps {
  /** The page's name in the kicker, for example "Review". Read first by screen readers. */
  kicker: string;
  /** The status sentence or heading after the kicker, for example "3 items need a person to decide". */
  title: ReactNode;
  /** One line under the heading. */
  lede?: ReactNode;
  /** Buttons or links beside the heading (wrap under it on a phone). */
  actions?: ReactNode;
  /** The page's own class, for example "review-page", for page styles. */
  className?: string;
  /** A notice under the heading, for example `<LimitRefusalNotice>` for a `?error=limit_<key>` redirect (W1-A4). */
  notice?: ReactNode;
  /** Set when the heading needs an id for aria-labelledby. */
  headingId?: string;
  children?: ReactNode;
}


export function AppPage({ kicker, title, lede, actions, notice, className, headingId, children }: AppPageProps) {
  return (
    <main className={appPageClass(className)}>
      <header className="ap-page-head">
        <h1 className="ap-page-title" id={headingId}>
          {/* The colon sits inside the kicker as .sr-suffix: the kicker is a block, and an absolutely positioned
              .visually-hidden colon makes the accessible name "Kicker : title" (found at the Wave 2 e2e gate). */}
          <span className="kicker">
            {kicker}
            <span className="sr-suffix">:</span>
          </span>{" "}
          <span className="ap-page-sentence">{title}</span>
        </h1>
        {actions ? <div className="ap-page-actions">{actions}</div> : null}
        {lede ? <p className="ap-page-lede muted">{lede}</p> : null}
      </header>
      {notice}
      {children}
    </main>
  );
}
