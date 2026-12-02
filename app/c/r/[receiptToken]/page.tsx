// /c/r/[receiptToken] (task 15.3; CR-01 task 34.1, CR1-R41.1 to CR1-R41.5, CR1-R42.2 to CR1-R42.4, OD-B = A, OD-K = A, page spec D5
// "Passport wallet"): the public Receipt_Page as a consent passport. UNVERIFIED: Next.js is not installed here.
// No sign-in; shows only what the receipts issued with this link record (AC-R37.10, N-07). "Withdraw this purpose" posts that
// receipt's id, "Withdraw everything" the person's purposes, both to /api/c/r/[receiptToken]. "Download my data (JSON)" is
// /api/c/r/[receiptToken]/export; "Erase my personal details" posts to /api/c/r/[receiptToken]/erase. The query carries fixed
// codes and an ISO time only. Logic: src/views/public-consent.ts and src/views/passport.ts.
import "../../../../styles/pages/trust.css";
import { publicDeps } from "../../../../src/web-data.ts";
import { logFailure } from "../../../../src/web-log.ts";
import { receiptPageView, withdrawalNotice } from "../../../../src/views/public-consent.ts";
import { passportView, receiptErrorText } from "../../../../src/views/passport.ts";
import { receiptErasureNotice } from "../../../../src/views/erasure.ts";
import { PURPOSE_LABELS } from "../../../../src/views/approvals.ts";
import { systemNow } from "../../../../src/platform/clock/index.ts";
import { Passport } from "../../../../components/trust/passport.tsx";
import { NoticeToast } from "../../../../components/stitch/notice-toast.tsx";

export const dynamic = "force-dynamic";

type Query = { new?: string; withdrawn?: string; at?: string; error?: string; erased?: string; erasure_requested?: string; due?: string };

export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ receiptToken: string }>; searchParams?: Promise<Query> }) {
  const { receiptToken } = await params;
  const q = (await searchParams) ?? {};
  let view;
  try {
    view = await receiptPageView((await publicDeps()).receipt, receiptToken);
  } catch (e) {
    logFailure("/c/r", e);
    return (
      <main className="app-page public-page">
        <h1>Your receipt</h1>
        <p role="alert" className="app-error">This page could not be loaded right now. Try again in a moment.</p>
      </main>
    );
  }
  if (view.state === "invalid") {
    return (
      <main className="app-page public-page">
        <h1>This link is not valid</h1>
        <p role="alert" className="app-error">{view.message}</p>
      </main>
    );
  }
  const notice = withdrawalNotice(q.withdrawn, q.at);
  const erasure = receiptErasureNotice(q);
  const error = receiptErrorText(q.error);
  const passport = passportView(view, q, systemNow(), { demo: view.demo, purposeLabels: PURPOSE_LABELS });
  const base = `/api/c/r/${encodeURIComponent(receiptToken)}`;
  return (
    <main className="ap-wrap passport-page">
      <header className="passport-page-head">
        <h1>Your receipt</h1>
        <p className="muted passport-lede">{view.message}</p>
      </header>
      {q.new ? (
        <p role="status" className="app-status">
          Thank you. Keep this page: it is your private receipt link.
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="app-status">
          {notice.text}
        </p>
      ) : null}
      {erasure ? (
        <p role="status" className="app-status">
          {erasure.text}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="app-error">
          {error}
        </p>
      ) : null}
      <NoticeToast message={notice ? "Withdrawal recorded. Waiting drafts for it are blocked." : erasure ? (erasure.kind === "erased" ? "Personal details erased" : "Erasure request recorded") : null} />

      <Passport view={passport} actions={{ withdraw: base, exportHref: `${base}/export`, erase: `${base}/erase` }} />

      <div className="grid2 passport-more">
        <section className="card pad" aria-labelledby="retention-h">
          <h2 id="retention-h">How long we keep your details</h2>
          <p>{view.retention}</p>
        </section>
        <section className="card pad" aria-labelledby="rights-h">
          <h2 id="rights-h">Your rights</h2>
          <ul className="passport-rights">
            {view.rights.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
