// Top bar (task 15.1; CR1-R19.1 to CR1-R19.4, Addendum 15.3, 15.5 and 15.7). Server component, rendered on every page by
// app/layout.tsx. It replaces the old signed-in nav bar and holds the skip link, the brand (with the *Simulated demo* tag on
// showcase pages and in a demo copy), the nav and the two switch islands. Which nav shows is decided in chrome-model.ts.
// Styles: .ap-topbar in styles/chrome.css.
import { topBarView, SIMULATED_DEMO_LABEL, SIMULATED_DEMO_TEXT, SIMULATED_DEMO_TITLE, type TopBarNav } from "./chrome-model.ts";
import { shellInput } from "./shell-context.ts";
import { MAIN_ID, TOP_BAR_ID } from "../../src/platform/ui/bar.ts";
import { BarClearance } from "./bar-clearance.tsx";
import { ModalButton } from "./modal.tsx";
import { MotionSwitch } from "./motion-switch.tsx";
import { ThemeSwitch } from "./theme-switch.tsx";

/** The brand mark: an original bolt drawn for ActionPotential, 18 px with a 2.4 stroke. Decorative; the name follows it. */
function BoltMark() {
  return (
    <span className="ap-brand-mark" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" focusable="false">
        <path d="M14.5 2.5 5.5 13.2h6l-2 8.3 9-11.2h-6.1l2.1-7.8Z" />
      </svg>
    </span>
  );
}

/** The *Simulated demo* tag. It is a button that explains what is simulated, so the label is never a mystery. */
function SimulatedDemoTag() {
  return (
    <ModalButton className="ap-sim-button" title={SIMULATED_DEMO_TITLE} label={<span className="sim-tag">{SIMULATED_DEMO_LABEL}</span>}>
      {SIMULATED_DEMO_TEXT.map((t) => (
        <p key={t}>{t}</p>
      ))}
    </ModalButton>
  );
}

function Nav({ nav }: { nav: TopBarNav }) {
  if (nav.kind === "none") return null;
  return (
    <nav className="ap-nav" aria-label="Main">
      <ul className="ap-nav-list">
        {nav.kind === "member"
          ? nav.links.map((l) => (
              <li key={l.href}>
                <a className="ap-nav-link" href={l.href} aria-current={l.current ? "page" : undefined}>
                  {l.label}
                </a>
              </li>
            ))
          : nav.links.map((l) => (
              <li key={l.href}>
                <a className={l.primary ? "btn primary sm ap-nav-cta" : "ap-nav-link"} href={l.href} aria-current={l.current ? "page" : undefined}>
                  {l.label}
                </a>
              </li>
            ))}
        {nav.kind === "member" ? (
          <li>
            <form className="ap-nav-form" method="post" action="/api/auth/signout">
              <button type="submit" className="ap-nav-link">
                Sign out
              </button>
            </form>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}

export async function TopBar({ path }: { path: string | null }) {
  const view = topBarView(await shellInput(path));
  return (
    <header id={TOP_BAR_ID} className={view.nav.kind === "none" ? "ap-topbar" : "ap-topbar ap-topbar-has-nav"}>
      <a className="ap-skip" href={`#${MAIN_ID}`}>
        Skip to content
      </a>
      <div className="ap-topbar-in">
        <div className="ap-brand-row">
          <a className="ap-brand" href="/">
            <BoltMark />
            <span className="ap-brand-name">ActionPotential</span>
          </a>
          {view.simulated ? <SimulatedDemoTag /> : null}
        </div>
        <Nav nav={view.nav} />
        <div className="ap-controls">
          <ThemeSwitch />
          <MotionSwitch />
        </div>
      </div>
      <BarClearance />
    </header>
  );
}
