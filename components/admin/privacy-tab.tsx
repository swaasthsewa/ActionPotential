// /admin Data and privacy tab (CR-01 task 52.4; CR1-R51.2, CR1-R51.3, OD-W tab 5). Server component. Open erasure requests with
// "Complete erasure" (the ErasureRequests component of CR1-R42.4; the result answers on this tab), "Export a person" (a GET
// search that lists people, each linking to the owner export), the retention table (RETENTION), the latest signed checkpoint
// (seq, short hash, time, signature check), the signing key id with "Rotate the signing key" (CR-02 W3-L8) and a link to /consent. The page has
// already checked that the session is the owner. Not legal advice (AC-R39.5, in the legal strip on every page). Logic in
// src/views/admin-privacy.ts; styles in styles/pages/admin-tabs.css and styles/pages/trust.css (.erasure-*).
import "../../styles/pages/trust.css";
import "../../styles/pages/admin-tabs.css";
import { logFailure } from "../../src/web-log.ts";
import { consentDeps, latestCheckpoint, openErasureRequests, settingsStore, workspaceClient } from "../../src/web-data.ts";
import { systemNow } from "../../src/platform/clock/index.ts";
import { checkpointView } from "../../src/modules/consent/checkpoint/index.ts";
import { erasureRequestViews, type ErasureRequestView } from "../../src/views/erasure.ts";
import { findPeopleForExport } from "../../src/views/export-picker-store.ts";
import {
  CONSENT_HREF,
  KEY_ROTATION_NOTE,
  LEDGER_LINK_TEXT,
  ROTATE_KEY_ACTION,
  ROTATE_KEY_LABEL,
  MAX_FIND_CHARS,
  NO_CHECKPOINT,
  adminErasureViews,
  checkpointSummary,
  exportPickerView,
  exportSearch,
  privacyNotice,
  retentionRows,
  type CheckpointSummaryView,
  type ExportCandidate,
} from "../../src/views/admin-privacy.ts";
import { ErasureRequests } from "../trust/erasure-requests.tsx";
import { StatusBadge } from "../shell.tsx";
import type { AdminTabProps } from "./tab-props.ts";

async function attempt<T>(where: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    logFailure(`/admin privacy ${where}`, e);
    return null;
  }
}

export async function PrivacyTab({ session, query }: AdminTabProps) {
  const ws = session.workspaceId;
  const search = exportSearch(query);
  const [requests, found, trust] = await Promise.all([
    attempt<ErasureRequestView[]>("erasure requests", async () => adminErasureViews(erasureRequestViews(await openErasureRequests(ws), systemNow()))),
    search === null ? Promise.resolve<ExportCandidate[] | null>([]) : attempt<ExportCandidate[]>("export search", async () => findPeopleForExport(await workspaceClient(), ws, search)),
    attempt<{ checkpoint: CheckpointSummaryView | null; keyId: string | null }>("checkpoint", async () => {
      const deps = await consentDeps();
      const [latest, keyId, settings] = await Promise.all([latestCheckpoint(ws), deps.signingKeyId(ws), (await settingsStore()).get(ws)]);
      return { checkpoint: checkpointSummary(checkpointView(latest, deps.keys), settings?.timezone ?? "UTC"), keyId };
    }),
  ]);
  const picker = exportPickerView(search, found);
  const notice = privacyNotice(query);
  const retention = retentionRows();

  return (
    <div className="atab-pane stack loose" data-tab="privacy">
      {notice ? (
        <p role={notice.kind} className={`card pad ${notice.kind === "alert" ? "tint-coral" : "tint-leaf"} atab-notice`}>
          {notice.text}
        </p>
      ) : null}

      <ErasureRequests requests={requests} headingLevel={2} className="card pad-lg" />

      <section className="card pad-lg stack" aria-labelledby="export-person-h">
        <h2 id="export-person-h">Export a person</h2>
        <p className="small muted">Download one person&apos;s details, facts, interactions and consent receipts as a JSON file, for a request to see their data.</p>
        <form method="get" action="/admin" role="search" aria-label="Find a person to export" className="atab-find">
          <input type="hidden" name="tab" value="privacy" />
          <div className="field">
            <label htmlFor="export-find">Name</label>
            <input id="export-find" name="find" type="search" defaultValue={picker.search} maxLength={MAX_FIND_CHARS} autoComplete="off" />
          </div>
          <button type="submit" className="btn line">
            Find
          </button>
        </form>
        {picker.message ? (
          <p className="small" role="status">
            {picker.message}
          </p>
        ) : null}
        {picker.results.length > 0 ? (
          <ul className="atab-people" aria-label="People found">
            {picker.results.map((p) => (
              <li key={p.id} className="card pad tint-bg2 atab-person">
                <span className="atab-person-name">
                  <strong>{p.name}</strong>
                  {p.status ? <StatusBadge kind="withdrew" /> : null}
                </span>
                <a className="btn line sm" href={p.href} download>
                  Export<span className="visually-hidden"> {p.name}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="card pad-lg stack" aria-labelledby="retention-h">
        <h2 id="retention-h">How long data is kept</h2>
        <div className="atab-table-wrap">
          <table className="atab-table atab-retention">
            <caption className="visually-hidden">Retention of each kind of data</caption>
            <thead>
              <tr>
                <th scope="col">Data</th>
                <th scope="col">Kept for</th>
                <th scope="col">Notes</th>
              </tr>
            </thead>
            <tbody>
              {retention.map((r) => (
                <tr key={r.key} data-retention={r.key}>
                  <th scope="row" data-label="Data">
                    {r.label}
                  </th>
                  <td data-label="Kept for">{r.window}</td>
                  <td data-label="Notes">
                    {r.note} <span className="mono small muted">{r.ref}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card pad-lg stack" aria-labelledby="admin-checkpoint-h">
        <h2 id="admin-checkpoint-h">Ledger checkpoint and signing key</h2>
        {trust === null ? (
          <p role="alert" className="card pad tint-coral small">
            The checkpoint could not be loaded right now. Nothing was changed. Try again in a moment.
          </p>
        ) : (
          <>
            {trust.checkpoint ? (
              <>
                <p>{trust.checkpoint.sentence}</p>
                <dl className="atab-facts">
                  <div>
                    <dt>Covers</dt>
                    <dd>Seq 1 to {trust.checkpoint.seq}</dd>
                  </div>
                  <div>
                    <dt>Head hash</dt>
                    <dd>
                      <code>{trust.checkpoint.hashShort}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Signed</dt>
                    <dd>
                      <time dateTime={trust.checkpoint.atIso}>{trust.checkpoint.at}</time>
                    </dd>
                  </div>
                  <div>
                    <dt>Signature</dt>
                    <dd>
                      <StatusBadge kind={trust.checkpoint.valid ? "signature_valid" : "signature_invalid"} />
                    </dd>
                  </div>
                </dl>
              </>
            ) : (
              <p>{NO_CHECKPOINT}</p>
            )}
            <dl className="atab-facts">
              <div>
                <dt>Signing key id</dt>
                <dd>
                  <code>{trust.keyId ?? "Not set"}</code>
                </dd>
              </div>
            </dl>
            <p className="small muted">{KEY_ROTATION_NOTE}</p>
            <form method="post" action={ROTATE_KEY_ACTION}>
              <button type="submit" className="btn line">
                <span>{ROTATE_KEY_LABEL}</span>
              </button>
            </form>
          </>
        )}
        <p>
          <a href={CONSENT_HREF}>{LEDGER_LINK_TEXT}</a>
        </p>
      </section>
    </div>
  );
}
