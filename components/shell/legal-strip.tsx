// Legal strip (task 15.1; CR1-R22.1, CR1-R22.2, AC-R39.5, Addendum 15.3). Server component at the foot of every page,
// rendered by app/layout.tsx. It replaces the per-page legal banner, so "Not legal advice" is on every page exactly once.
// The text is in chrome-model.ts; styles: .ap-legal in styles/chrome.css.
import { legalStripView } from "./chrome-model.ts";
import { shellInput } from "./shell-context.ts";

export async function LegalStrip({ path }: { path: string | null }) {
  const v = legalStripView(await shellInput(path));
  return (
    <footer className="ap-legal">
      <div className="ap-legal-in">
        <p className="ap-legal-text">
          <strong>{v.lead}</strong> {v.text}
          {v.sample ? ` ${v.sample}` : null}
        </p>
        <span className="pill plum ap-legal-pill">{v.pill}</span>
      </div>
    </footer>
  );
}
