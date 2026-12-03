// The operator console shell (CR-01 task 56.2; CR1-R53.4, CR1-R53.7). app/layout.tsx leaves out the workspace chrome (top
// bar, workspace nav, Judge Mode panel, legal strip) for this zone, so this layout draws the whole frame: a skip link, the
// console name, the tab navigation (src/ops/tabs.ts) once signed in, and the focusable main region. The robots metadata
// renders <meta name="robots" content="noindex, nofollow">; middleware also sends X-Robots-Tag. With the console off this
// answers the not-found page. A layout is not a security boundary: every page calls requireOperator() itself.
import type { ReactNode } from "react";
import { headers } from "next/headers";
import "./ops.css";
import { requireOpsZone } from "../../src/ops/ops-server.ts";
import { OPS_SIGNIN_PATH } from "../../src/ops/zone.ts";
import { currentOpsTab, OPS_TABS, opsTabHref } from "../../src/ops/tabs.ts";
import { MAIN_ID } from "../../src/platform/ui/bar.ts";

export const metadata = { title: "Operator console", robots: { index: false, follow: false } };

export default async function OpsLayout({ children }: { children: ReactNode }) {
  requireOpsZone();
  const path = (await headers()).get("x-ap-path");
  const signIn = path === OPS_SIGNIN_PATH;
  const current = currentOpsTab(path);
  return (
    <>
      <header className="ops-bar">
        <a className="ap-skip" href={`#${MAIN_ID}`}>
          Skip to content
        </a>
        <div className="ops-bar-in">
          {signIn ? (
            <span className="ops-brand">Operator console</span>
          ) : (
            <a className="ops-brand" href="/ops" aria-current={path === "/ops" ? "page" : undefined}>
              Operator console
            </a>
          )}
          {signIn ? null : (
            <nav className="ops-tabs" aria-label="Operator console tabs">
              <ul>
                {OPS_TABS.map((t) => (
                  <li key={t.slug}>
                    <a href={opsTabHref(t)} aria-current={current?.slug === t.slug ? "page" : undefined}>
                      {t.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
      </header>
      <div id={MAIN_ID} className="ops-main" tabIndex={-1}>
        {children}
      </div>
    </>
  );
}
