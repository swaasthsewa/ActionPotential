// Shared pieces of the operator console tab pages (CR-01 tasks 59.1 and 59.2; CR1-R54): the page heading with its one-line
// lede, a labelled scroll region for a wide table (focusable, so a keyboard can scroll it, as the Members tab's permission
// table does), and the status pill. Server components; styles in app/ops/ops.css.
import type { ReactNode } from "react";

export function OpsHead({ title, lede }: { title: string; lede: string }) {
  return (
    <header className="ops-head">
      <h1>{title}</h1>
      <p className="ops-lede">{lede}</p>
    </header>
  );
}

/** A wide table scrolls inside this region at narrow widths, never the page. */
export function TableRegion({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ops-table-wrap" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

export function StatusPill({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <span className={ok ? "pill leaf" : "pill coral"}>{children}</span>;
}

/** The message shown when a tab's data could not be read. */
export function LoadFailed({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="card pad tint-coral">
      {children}
    </p>
  );
}
