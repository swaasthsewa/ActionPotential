// Shared shell components (task 10.2). UNVERIFIED under Next.js. Logic lives in shell-model.ts; styles use tokens only (components/shell.css).
import type { ReactNode } from "react";
import { Icon } from "./icons/icon.tsx";
import {
  evidencePopover,
  liveRegion,
  simulatedLabel,
  skeletonView,
  statusBadge,
  statusBadgeText,
  summarySlot,
  type BadgeKind,
  type StateView,
} from "./shell-model.ts";

/**
 * A status as a pill: an icon and one plain word, tinted by its tone (CR1-R12.1, AC-R34.12). An optional `detail` follows the
 * word in the same pill ("Sent · reminder in 3 days").
 */
export function StatusBadge({ kind, detail }: { kind: BadgeKind; detail?: string | null }) {
  const b = statusBadge(kind);
  return (
    <span className={b.className} data-tone={b.tone}>
      <Icon name={b.icon} />
      {statusBadgeText(kind, detail)}
    </span>
  );
}

export function PageSummary({ sentence, fallback }: { sentence?: string | null; fallback: string }) {
  return <p className="app-lede">{summarySlot(sentence, fallback)}</p>;
}

export function Skeleton({ label, rows }: { label?: string; rows?: number }) {
  const v = skeletonView(label, rows);
  return (
    <div aria-busy="true" role="status" aria-label={v.label}>
      {Array.from({ length: v.rows }, (_, i) => (
        <div key={i} className="shell-skeleton" aria-hidden="true" />
      ))}
    </div>
  );
}

/** Empty, error, offline and partial states. The retry button posts to the same page, so it needs no script. */
export function StateBlock({ state }: { state: StateView }) {
  return (
    <section className="app-card" role={state.role} aria-live={state.live}>
      <h2>{state.title}</h2>
      <p>{state.message}</p>
      {state.action?.href ? (
        <a className="app-button" href={state.action.href}>
          {state.action.label}
        </a>
      ) : state.action ? (
        <form method="get">
          <button type="submit">{state.action.label}</button>
        </form>
      ) : null}
    </section>
  );
}

/** The *Simulated* tag on every value a Simulator made (CR1-R14.2, AC-R34.15). */
export function Simulated() {
  const s = simulatedLabel();
  return (
    <span className={s.className} title={s.description}>
      <Icon name={s.icon} />
      {s.label}
    </span>
  );
}

export function Evidence({ items }: { items: readonly string[] }) {
  const e = evidencePopover(items);
  return (
    <details className="shell-evidence">
      <summary>{e.trigger}</summary>
      {e.empty ? (
        <p>{e.empty}</p>
      ) : (
        <ul>
          {e.items.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      )}
    </details>
  );
}

export function LiveRegion({ text, urgent }: { text: string; urgent?: boolean }) {
  const l = liveRegion(text, urgent);
  return (
    <p role={l.role} aria-live={l.ariaLive}>
      {l.text}
    </p>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label>
      {label}
      {hint ? <span className="app-muted">{hint}</span> : null}
      {children}
    </label>
  );
}
