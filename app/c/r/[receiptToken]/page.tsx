// /c/r/[receiptToken] (task 15.3): the public Receipt_Page. UNVERIFIED: Next.js is not installed here.
// No sign-in; shows only the holder's own receipts. One Withdraw button per purpose and "Withdraw everything" post to /api/c/r/[receiptToken].
import { publicDeps } from "../../../../src/web-data.ts";
import { receiptPageView, withdrawalNotice } from "../../../../src/views/public-consent.ts";

export const dynamic = "force-dynamic";

export default async function ReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ receiptToken: string }>;
  searchParams?: Promise<{ new?: string; withdrawn?: string; at?: string; error?: string }>;
}) {
  const { receiptToken } = await params;
  const q = (await searchParams) ?? {};
  let view;
  try {
    view = await receiptPageView((await publicDeps()).receipt, receiptToken);
  } catch {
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
  const action = `/api/c/r/${encodeURIComponent(receiptToken)}`;
  return (
    <main className="app-page public-page">
      <h1>Your receipt</h1>
      <p className="app-lede">{view.businessName}</p>
      {q.new ? <p role="status" className="app-status">Thank you. Keep this page: it is your private receipt link.</p> : null}
      {notice ? <p role="status" className="app-status">{notice.text}</p> : null}
      {q.error ? (
        <p role="alert" className="app-error">
          {q.error === "choice" ? "That choice is not on your receipt." : "Your request could not be completed right now. Nothing was changed. Try again."}
        </p>
      ) : null}
      <p>{view.message}</p>
      <ul className="app-list">
        {view.items.map((i) => (
          <li key={i.purpose} className="app-card">
            <h2>{i.words}</h2>
            <dl>
              <dt>When</dt>
              <dd>{i.when}</dd>
              <dt>Where</dt>
              <dd>{i.where}</dd>
              <dt>How</dt>
              <dd>{i.how}</dd>
              <dt>Channel</dt>
              <dd>{i.channels}</dd>
              <dt>Status</dt>
              <dd>{i.state === "active" ? "You agreed" : "You withdrew"}</dd>
            </dl>
            {i.withdrawLabel ? (
              <form method="post" action={action}>
                <input type="hidden" name="which" value={i.purpose} />
                <button type="submit" className="app-button">{i.withdrawLabel}</button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      {view.canWithdrawAll ? (
        <form method="post" action={action}>
          <input type="hidden" name="which" value="all" />
          <button type="submit" className="app-button">{view.withdrawAllLabel}</button>
        </form>
      ) : null}
      <section className="app-card">
        <h2>How long we keep your details</h2>
        <p>{view.retention}</p>
      </section>
      <section className="app-card">
        <h2>Your rights</h2>
        <ul>
          {view.rights.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <p>{view.grievanceContact ? `Grievance contact: ${view.grievanceContact}` : "Ask the business for its grievance contact."}</p>
      </section>
      <p role="note" className="shell-banner">{view.legal}</p>
    </main>
  );
}
