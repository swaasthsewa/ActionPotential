// /imports/[id] (tasks 18.3, 19.3, 20.2): the import's status, the open question ("Which of these is you?", the date order, or
// the user's own addresses), and the Import result with each fact's quote. Logic in src/views/imports.ts, src/views/import-result.ts
// and src/modules/imports.
// CR-02: the other person's WhatsApp number is asked inline when the chat has none (W1-G2, CR2-R14.2), and the page checks
// again every 3 seconds while the import is in progress, with a <noscript> meta refresh when JavaScript is off (W1-G3,
// CR2-R14.3). The CSP has no directive that governs a meta refresh, and the island's refresh is a same-origin fetch.
// CR-02 W2-G6 (CR2-R32.3): on the V1 shell (AppPage); the <noscript> meta refresh stays in the page body, outside any
// loading state (this route is not in the (streamed) group). W2-G5 (CR2-R26.2): a finished import links to the person it
// joined and to their open drafts ("Who this joined", src/views/import-stitch.ts).
// W3-G7 (CR2-R44.1, CR2-R44.2): a WhatsApp group chat asks, in one plain form that works without JavaScript, who the user is
// and which others are buyers; the business's own numbers and names (Own_Identifiers) are not offered. A mailbox lists the
// business's own addresses apart: they always count as the user's.
import { logFailure } from "../../../src/web-log.ts";
import { notFound } from "next/navigation";
import { workspaceClient, importFacts, importsReader, importWriteStore, sessionOrRedirect } from "../../../src/web-data.ts";
import { importPromises } from "../../../src/modules/imports/conversation-store.ts";
import { localDay } from "../../../src/modules/imports/promises.ts";
import { now } from "../../../src/platform/clock/index.ts";
import { importDetailView, REFRESH_SECONDS } from "../../../src/views/imports.ts";
import { CONTACT_MESSAGES, GROUP_TEXT, isContactCode, type ContactAskView } from "../../../src/views/import-flows.ts";
import { ownIdentifiers } from "../../../src/ops/contracts.ts";
import { MAX_CONTACT_INPUT } from "../../../src/modules/imports/conversation.ts";
import { AutoRefresh } from "./auto-refresh.tsx";
import { importResultView, type ImportResultView } from "../../../src/views/import-result.ts";
import { questionView, type QuestionView } from "../../../src/modules/imports/index.ts";
import { importStitch } from "../../../src/modules/imports/pg-store.ts";
import { PASTE_SOURCE } from "../../../src/modules/imports/sources.ts";
import { importStitchView, type ImportStitchView } from "../../../src/views/import-stitch.ts";
import { Evidence, Simulated, StatusBadge } from "../../../components/shell.tsx";
import { AppPage } from "../../../components/shell/app-page.tsx";

export const dynamic = "force-dynamic";

function Question({ id, q, error, dateOrder }: { id: string; q: QuestionView; error: boolean; dateOrder?: string }) {
  const action = `/api/imports/${encodeURIComponent(id)}/answer`;
  if (q.source === "mbox") {
    return (
      <form method="post" action={action} className="auth-form">
        <input type="hidden" name="source" value="mbox" />
        <p>
          {q.kept} {q.kept === 1 ? "mail" : "mails"} kept and {q.skipped} skipped as newsletters, automatic replies, receipts or no-reply senders.
        </p>
        <fieldset>
          <legend>{q.sentence} Tick every address you send from. Mails from these count as yours.</legend>
          {q.addresses.map((a) => (
            <label key={a.address} className="public-tick">
              <input type="checkbox" name="mine" value={a.address} />
              {a.address} ({a.mailCount} {a.mailCount === 1 ? "mail" : "mails"})
            </label>
          ))}
        </fieldset>
        {q.ownAddresses.length > 0 ? (
          <p>
            These are your business&apos;s own addresses, so their mails always count as yours: {q.ownAddresses.map((a) => a.address).join(", ")}.
          </p>
        ) : null}
        <button type="submit">Read the mails</button>
      </form>
    );
  }
  const f = q.flow;
  if (f.step === "date_order") {
    return (
      <form method="get" action={`/imports/${encodeURIComponent(id)}`} className="auth-form">
        <fieldset>
          <legend>{f.sentence} Both orders fit every date in the file.</legend>
          {f.options.map((o) => (
            <label key={o.value} className="public-tick">
              <input type="radio" name="dateOrder" value={o.value} required />
              {o.label}
            </label>
          ))}
        </fieldset>
        <button type="submit">Use this date order</button>
      </form>
    );
  }
  if (f.step === "group_buyers") {
    const keepOrder = dateOrder === "dayFirst" || dateOrder === "monthFirst" ? <input type="hidden" name="dateOrder" value={dateOrder} /> : null;
    return (
      <>
        <form method="post" action={action} className="auth-form">
          <input type="hidden" name="source" value="whatsapp" />
          {keepOrder}
          {error ? (
            <p role="alert" className="app-error">
              {GROUP_TEXT.error}
            </p>
          ) : null}
          <p>
            This is a group chat: {f.messageCount} messages from {f.participants.length} people{f.range ? `, from ${f.range.from} to ${f.range.to}` : ""}.
          </p>
          <fieldset>
            <legend>{f.sentence}</legend>
            {f.participants.map((p, i) => (
              <div key={p.name} className="public-tick">
                <input type="radio" id={`me-${i}`} name="me" value={p.name} required />
                <label htmlFor={`me-${i}`}>
                  {p.name} ({p.messageCount} {p.messageCount === 1 ? "message" : "messages"})
                </label>
              </div>
            ))}
          </fieldset>
          <fieldset aria-describedby="buyers-hint">
            <legend>{f.buyersSentence}</legend>
            <p id="buyers-hint" className="auth-hint">
              {GROUP_TEXT.buyersHint}
              {f.ownLeftOut > 0 ? ` ${GROUP_TEXT.ownLeftOut}` : ""}
            </p>
            {f.candidates.map((p, i) => (
              <div key={p.name} className="public-tick">
                <input type="checkbox" id={`buyer-${i}`} name="buyer" value={p.name} />
                <label htmlFor={`buyer-${i}`}>
                  {p.name} ({p.messageCount} {p.messageCount === 1 ? "message" : "messages"})
                </label>
              </div>
            ))}
          </fieldset>
          <button type="submit">Import the buyers</button>
        </form>
        <form method="post" action={action} className="auth-form">
          <input type="hidden" name="source" value="whatsapp" />
          <input type="hidden" name="close" value="group" />
          {keepOrder}
          <button type="submit" className="app-button">
            Import nobody and close
          </button>
        </form>
      </>
    );
  }
  if (f.step === "who_are_you") {
    return (
      <form method="post" action={action} className="auth-form">
        <input type="hidden" name="source" value="whatsapp" />
        {dateOrder === "dayFirst" || dateOrder === "monthFirst" ? <input type="hidden" name="dateOrder" value={dateOrder} /> : null}
        {error ? (
          <p role="alert" className="app-error">
            Choose which of these is you.
          </p>
        ) : null}
        <p>
          {f.messageCount} messages{f.range ? `, from ${f.range.from} to ${f.range.to}` : ""}.
        </p>
        <fieldset>
          <legend>{f.sentence}</legend>
          {f.participants.map((p) => (
            <label key={p.name} className="public-tick">
              <input type="radio" name="me" value={p.name} required />
              {p.name} ({p.messageCount} messages)
            </label>
          ))}
        </fieldset>
        <button type="submit">This is me</button>
      </form>
    );
  }
  return (
    <form method="post" action={action} className="auth-form">
      <input type="hidden" name="source" value="whatsapp" />
      <p role="alert" className="app-error">
        {f.sentence}
      </p>
      <button type="submit">Close this import</button>
    </form>
  );
}

function ContactAsk({ id, c, error }: { id: string; c: ContactAskView; error: string | null }) {
  return (
    <section aria-labelledby="contact-h" className="app-card">
      <h2 id="contact-h">{c.heading}</h2>
      {c.step === "pending" ? (
        <p role="status">{c.sentence}</p>
      ) : (
        <form method="post" action={`/api/imports/${encodeURIComponent(id)}/contact`} className="auth-form">
          <p>{c.sentence}</p>
          {error ? (
            <p role="alert" className="app-error" id="contact-error">
              {error}
            </p>
          ) : null}
          <label>
            {c.label}
            <input
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              required
              maxLength={MAX_CONTACT_INPUT}
              aria-describedby={error ? "contact-error" : undefined}
              aria-invalid={error ? true : undefined}
            />
            <span className="auth-hint">{c.hint}</span>
          </label>
          <button type="submit">{c.button}</button>
        </form>
      )}
    </section>
  );
}

function Stitch({ s }: { s: ImportStitchView }) {
  return (
    <section aria-labelledby="stitch-h" className="app-card">
      <h2 id="stitch-h">{s.heading}</h2>
      <p>{s.sentence}</p>
      {s.people.length > 0 ? (
        <ul>
          {s.people.map((p) => (
            <li key={p.key}>
              {p.href ? <a href={p.href}>{p.name}</a> : p.name}
              {p.note ? ` ${p.note}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {s.drafts.length > 0 ? (
        <ul aria-label="Open drafts">
          {s.drafts.map((d) => (
            <li key={d.key}>
              <a href={d.href}>{d.label}</a>
            </li>
          ))}
        </ul>
      ) : null}
      {s.review ? (
        <p>
          <a href={s.review.href}>{s.review.label}</a>
        </p>
      ) : null}
    </section>
  );
}

// Each fact and promise a Simulator wrote carries the Simulated tag (facts.simulated, CR1-R14.2).
function Result({ id, r, contactError }: { id: string; r: ImportResultView; contactError: string | null }) {
  return (
    <>
      {r.chat?.group ? (
        <p>
          {r.chat.group.sentence} {r.chat.messages} {r.chat.messages === 1 ? "message" : "messages"}{r.chat.from ? `, from ${r.chat.from} to ${r.chat.to}` : ""}.
        </p>
      ) : r.chat ? (
        <p>
          Chat with {r.chat.counterpart ?? "one person"}: {r.chat.messages} {r.chat.messages === 1 ? "message" : "messages"}{r.chat.from ? `, from ${r.chat.from} to ${r.chat.to}` : ""}.
        </p>
      ) : null}
      {r.mailbox ? (
        <section aria-labelledby="filter-h" className="app-card">
          <h2 id="filter-h">What was kept and skipped</h2>
          <p>
            {r.mailbox.kept} mails kept, in {r.mailbox.threads} threads.
          </p>
          {r.multiParty ? <p>{r.multiParty}</p> : null}
          <ul>
            {r.mailbox.skipped.map((s) => (
              <li key={s.label}>
                {s.label}: {s.count} skipped
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {r.mailbox && r.mailbox.oweReply.length > 0 ? (
        <section aria-labelledby="owe-h" className="app-card">
          <h2 id="owe-h">You owe a reply</h2>
          <p>They wrote last and you have not replied in these threads.</p>
          <ul>
            {r.mailbox.oweReply.map((o, i) => (
              <li key={i}>
                {o.subject}, from {o.from}
                {o.lastAt ? `, ${o.lastAt.slice(0, 10)}` : ""}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {r.basis ? (
        <section aria-labelledby="basis-h" className="app-card">
          <h2 id="basis-h">Basis to follow up</h2>
          <p>{r.basis.sentence}</p>
          {r.basis.skipped.length > 0 ? (
            <ul>
              {r.basis.skipped.map((s) => (
                <li key={s}>Not recorded for {s}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      {r.contact ? <ContactAsk id={id} c={r.contact} error={contactError} /> : null}
      {r.promises.length > 0 ? (
        <section aria-labelledby="promises-h">
          <h2 id="promises-h">Promises</h2>
          <p>What was promised, by whom and by when. A promise past its date is marked Overdue.</p>
          <ul className="app-list">
            {r.promises.map((p, i) => (
              <li key={i} className="app-card">
                <p>
                  {p.overdue ? <StatusBadge kind="overdue" /> : null} {p.who}: {p.what}
                </p>
                {p.simulated ? <Simulated /> : null}
                <p>By: {p.due}</p>
                <Evidence items={[p.quote]} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {r.groups.filter((g) => !(g.label === "Promises" && r.promises.length > 0)).map((g) => (
        <section key={g.label} aria-label={g.label}>
          <h2>{g.label}</h2>
          <ul className="app-list">
            {g.facts.map((f, i) => (
              <li key={i} className="app-card">
                <p>
                  {f.value}
                  {f.low ? " (low confidence: waiting in the review queue)" : ""}
                </p>
                {f.simulated ? <Simulated /> : null}
                <Evidence items={f.quotes} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

export default async function ImportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ error?: string; dateOrder?: string; duplicate?: string; done?: string }> }) {
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const session = await sessionOrRedirect();
  let load: Parameters<typeof importDetailView>[0];
  let question: QuestionView | null = null;
  let result: ImportResultView | null = null;
  let stitch: ImportStitchView | null = null;
  try {
    const record = await (await importsReader()).get(session.workspaceId, id);
    load = { ok: true, record };
    if (record?.status === "needs_answer") {
      const row = await (await importWriteStore()).get(session.workspaceId, id);
      // The business's own numbers, addresses and name are never offered as people (W3-G7); a failed read shows the error state.
      question = row ? questionView(row, q.dateOrder, row.pendingText === null ? null : await ownIdentifiers(session.workspaceId)) : null;
    } else if (record && (record.status === "processing" || record.status === "done")) {
      const p = await importPromises(await workspaceClient(), session.workspaceId, id);
      const today = localDay(now({ clockOffsetDays: p.clockOffsetDays }), p.timeZone);
      result = importResultView(record.source, record.status, record.counts, await importFacts(session.workspaceId, id), { lines: p.lines, today });
      if (record.status === "done") stitch = importStitchView(record.status, await importStitch(await workspaceClient(), session.workspaceId, id));
    }
  } catch (e) {
    logFailure("/imports/[id]", e);
    load = { ok: false };
  }
  const view = importDetailView(load, id);
  if (view.state === "missing") notFound();
  if (view.state === "error") {
    return (
      <AppPage kicker="Imports" title="Import" className="imports-page">
        <p className="app-error" role="alert">
          {view.sentence}. Nothing was changed.
        </p>
        <a className="app-button" href={view.action.href}>
          {view.action.label}
        </a>
      </AppPage>
    );
  }
  const r = view.row;
  // A contact error is shown next to the number field; "contact_closed" has no field, so it shows at the top.
  const contactError = isContactCode(q.error) && q.error !== "contact_closed" ? CONTACT_MESSAGES[q.error] : null;
  // In progress, or waiting for the steps that run again after a number was added: the page checks again by itself.
  const refreshing = r.refreshing || result?.contact?.step === "pending";
  const pasted = load.ok && load.record?.source === PASTE_SOURCE;
  return (
    <AppPage kicker="Imports" title={r.sourceLabel} lede={result?.sentence ?? view.sentence} className="imports-page">
      {q.duplicate ? (
        <p role="status">
          {pasted ? "This text was pasted before, so nothing new was added. This is the earlier import." : "This file was imported before, so nothing new was added. This is the earlier import."}
        </p>
      ) : null}
      {refreshing ? (
        <>
          <AutoRefresh seconds={REFRESH_SECONDS} />
          <noscript>
            <meta httpEquiv="refresh" content={String(REFRESH_SECONDS)} />
          </noscript>
        </>
      ) : null}
      {q.error === "contact_closed" ? (
        <p role="alert" className="app-error">
          {CONTACT_MESSAGES.contact_closed}
        </p>
      ) : null}
      {q.error === "unavailable" ? (
        <p role="alert" className="app-error">
          The answer could not be saved right now. Nothing was changed. Try again in a moment.
        </p>
      ) : null}
      <p className="app-status">
        <StatusBadge kind={r.badge} />
      </p>
      <p>{r.reason}</p>
      <p role="status" aria-live="polite">
        {r.progressText}
      </p>
      {r.percent !== null ? <progress max={100} value={r.percent} aria-label="Progress" /> : null}
      {question ? <Question id={id} q={question} error={q.error === "question"} dateOrder={q.dateOrder} /> : null}
      {stitch ? <Stitch s={stitch} /> : null}
      {result ? <Result id={id} r={result} contactError={contactError} /> : null}
      {refreshing ? (
        <p>This page checks again every {REFRESH_SECONDS} seconds by itself.</p>
      ) : null}
      {r.statusWord === "In progress" || refreshing ? (
        <form method="get">
          <button type="submit" className="app-button">
            Check again
          </button>
        </form>
      ) : null}
      {r.errors.length > 0 && r.tone !== "bad" ? (
        <section aria-labelledby="errors-h">
          <h2 id="errors-h">What went wrong</h2>
          <ul>
            {r.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <p>
        <a href="/imports">Back to imports</a>
      </p>
    </AppPage>
  );
}
