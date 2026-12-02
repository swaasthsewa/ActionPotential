// The header of each marketing page (CR-01 tasks 54.2 to 54.4; CR1-R52.1): kicker, the page's h1, the lede and the actions.
// Server component. The first action is the primary button; the rest are line buttons.
import type { ReactNode } from "react";

export interface HeroAction {
  text: string;
  href: string;
}

export function MarketingHero({ kicker, title, lede, actions, children }: { kicker: string; title: string; lede: string; actions: readonly HeroAction[]; children?: ReactNode }) {
  return (
    <header className="mk-hero">
      <p className="kicker">{kicker}</p>
      <h1>{title}</h1>
      <p className="mk-hero-lede">{lede}</p>
      {children}
      {actions.length > 0 ? (
        <div className="flex-wrap mk-actions">
          {actions.map((a, i) => (
            <a key={a.href} className={i === 0 ? "btn primary" : "btn line"} href={a.href}>
              {a.text}
            </a>
          ))}
        </div>
      ) : null}
    </header>
  );
}

/** The closing card of a marketing page: one line and the next steps. */
export function NextSteps({ title, text, actions }: { title: string; text: string; actions: readonly HeroAction[] }) {
  return (
    <section className="card pad-lg tint-bg2 mk-next" aria-labelledby="mk-next-h">
      <div className="mk-next-text">
        <h2 id="mk-next-h">{title}</h2>
        <p className="muted">{text}</p>
      </div>
      <div className="flex-wrap mk-actions">
        {actions.map((a, i) => (
          <a key={a.href} className={i === 0 ? "btn primary" : "btn line"} href={a.href}>
            {a.text}
          </a>
        ))}
      </div>
    </section>
  );
}
