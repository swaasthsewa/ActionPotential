// Plan limit notices and refusals (CR-01 task 63.2; CR1-R56.4, CR1-R56.5, CR1-R56.8). Server components; the words come from
// src/views/limit-notices.ts and the reads from src/views/limit-notices-store.ts.
//   LimitNotices        Today and /admin: one sun card per limited key at or past 80% of its value (coral once reached). Never
//                       on a demo copy, and nothing for a workspace with no plan.
//   LimitRefusalNotice  a page's `?error=limit_<key>` code, as the refusal built from the current values: why, when the count
//                       resets and what to do. Any other code renders nothing, so the page's own error words stay as they are.
//                       When the figures cannot be read, or the plan no longer limits the key, it says so in fixed words.
// A failed read is logged and renders nothing: the notice is information, and the page must still open.
import { logFailure } from "../src/web-log.ts";
import { workspaceClient } from "../src/web-data.ts";
import { loadConfig } from "../src/platform/config/index.ts";
import type { SessionInfo } from "../src/platform/auth/session.ts";
import { loadLimitState } from "../src/views/limit-notices-store.ts";
import { LIMIT_REFUSED_FALLBACK, NOTICE_KEYS, limitKeyOfError, limitNotices, limitRefusal, type LimitNoticeView } from "../src/views/limit-notices.ts";
import type { Refusal } from "../src/platform/limits/index.ts";

const globalBudget = (): number => loadConfig().get("AI_DAILY_TOKEN_BUDGET");

export async function LimitNotices({ session, demo }: { session: Pick<SessionInfo, "workspaceId" | "role">; demo: boolean }) {
  // CR1-R56.8: a demo copy shows none, so nothing is read for one.
  if (demo) return null;
  let notices: LimitNoticeView[] = [];
  try {
    const s = await loadLimitState(await workspaceClient(), session.workspaceId, NOTICE_KEYS);
    notices = limitNotices({ ...s, demo, globalBudget: globalBudget(), owner: session.role === "owner" });
  } catch (e) {
    logFailure("limit notices", e);
  }
  if (notices.length === 0) return null;
  return (
    <section className="limit-notices stack tight" aria-label="Plan limits">
      {notices.map((n) => (
        <p key={n.key} className={`card pad small tint-${n.tone}`} data-limit={n.key}>
          {n.text}
        </p>
      ))}
    </section>
  );
}

export async function LimitRefusalNotice({ session, error }: { session: Pick<SessionInfo, "workspaceId" | "role">; error: string | undefined }) {
  const key = limitKeyOfError(error);
  if (!key) return null;
  let refusal: Refusal | null = null;
  try {
    const s = await loadLimitState(await workspaceClient(), session.workspaceId, [key]);
    refusal = limitRefusal({ key, limits: s.limits, used: s.levels[key] ?? 0, now: s.now, timeZone: s.timeZone, globalBudget: globalBudget(), owner: session.role === "owner" });
  } catch (e) {
    logFailure("limit refusal", e);
  }
  return (
    <p role="alert" className="app-error" data-limit={key}>
      {refusal?.text ?? LIMIT_REFUSED_FALLBACK}
    </p>
  );
}
