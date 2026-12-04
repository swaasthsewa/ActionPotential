// /demo (task 25.2, AC-R13.1, AC-R46.1): the three Demo_Personas. Public. Each button makes a private Demo_Copy and signs in.
// `?next=` (CR-01 task 37.2, src/views/demo-next.ts) is passed on to the sign-in, which opens that page in the new copy.
// CR-02 W2-K6 (CR2-R32.5): on the V1 shell (AppPage), with the persona buttons as they were.
// CR-02 W2-K5 (CR2-R26.3, WIN-02): the paste box with a sample Hinglish chat. Inside a demo copy it posts to /api/demo/paste
// and `?pasted=<import id>` shows the board: the import being read, then the sources joining one person, then "Draft a
// reply" and the draft appearing (components/stitch/paste-stitch.tsx). A visitor starts an owner copy to paste; a member of
// a real workspace is sent to Paste a chat on Imports, so nothing from this page lands in a real workspace.
// CR-02 W2-K4 (CR2-R31.1): inside a demo copy, the time travel pills (components/showcase/time-travel.tsx).
// CR-02 W5-03 (CR2-R32.7): inside a demo copy the shell shows the member top bar here (chrome-model.ts), and the persona buttons
// read "Start a fresh copy as ..." with one line under them; they carry no `next` from the link, so each one makes a new copy.
// CR-02 W6-04 (CR2-R32.9): the booth staff and admissions officer buttons send their own `next` "expo", in and out of a copy,
// so their copy opens in Expo Mode; a staff sign-in never keeps a copy (reusesCopy is for the owner only).
import { AppPage } from "../../components/shell/app-page.tsx";
import { PasteStitch } from "../../components/stitch/paste-stitch.tsx";
import { TimeTravelPills } from "../../components/showcase/time-travel.tsx";
import { demoEnabled, isDemoCopy, workspaceClient } from "../../src/web-data.ts";
import { requireSession } from "../../src/auth-server.ts";
import { logFailure } from "../../src/web-log.ts";
import { demoErrorText, demoPageView } from "../../src/views/demo.ts";
import { parseDemoNext } from "../../src/views/demo-next.ts";
import { DEMO_PASTE_NEXT, parsePastedId, pasteBoardView, pasteBoxView, pasteErrorText, type PasteBoardView, type PasteViewer } from "../../src/views/demo-paste.ts";
import { loadPasteResult } from "../../src/views/demo-paste-store.ts";
import { demoClockOffset } from "../../src/modules/demo/clock-pg.ts";
import { loadWorkspaceContext } from "../../src/modules/scheduler-jobs/pg-store.ts";
import { now, systemNow } from "../../src/platform/clock/index.ts";
import "../../styles/pages/demo.css";

export const dynamic = "force-dynamic";

interface Viewer {
  kind: PasteViewer;
  workspaceId: string | null;
}

/** Who is looking: a visitor, a member of a live demo copy, or a member of a real workspace. A failed read is a visitor. */
async function viewer(): Promise<Viewer> {
  try {
    const gate = await requireSession();
    if (!gate.ok) return { kind: "visitor", workspaceId: null };
    const ws = gate.session.workspaceId;
    return (await isDemoCopy(ws)) ? { kind: "copy", workspaceId: ws } : { kind: "member", workspaceId: null };
  } catch (e) {
    logFailure("/demo session", e);
    return { kind: "visitor", workspaceId: null };
  }
}

export default async function DemoPage({ searchParams }: { searchParams?: Promise<{ error?: string; next?: string; pasted?: string; paste_error?: string }> }) {
  const q = (await searchParams) ?? {};
  const who = await viewer();
  const view = demoPageView(demoEnabled(), who.kind);
  const error = demoErrorText(q.error);
  // CR-01 task 37.2: a showcase or Judge_Tour link carries the page to open in the new copy; only allow-listed values pass on.
  const next = view.carriesNext && parseDemoNext(q.next) ? q.next : undefined;
  let at = systemNow();
  let offset: number | null = null;
  let board: PasteBoardView | null = null;
  if (who.kind === "copy" && who.workspaceId) {
    try {
      const client = await workspaceClient();
      at = now(await loadWorkspaceContext(client, who.workspaceId));
      offset = await demoClockOffset(client, who.workspaceId);
      const pasted = parsePastedId(q.pasted);
      const result = pasted ? await loadPasteResult(client, who.workspaceId, pasted) : null;
      board = result ? pasteBoardView(result) : null;
    } catch (e) {
      logFailure("/demo copy", e);
    }
  }
  const box = pasteBoxView(who.kind, at);
  const pasteError = pasteErrorText(q.paste_error);
  const showPaste = view.enabled || who.kind === "copy";
  return (
    <AppPage
      kicker="Demo"
      title="Try ActionPotential"
      lede={view.sentence}
      className="demo-page"
      notice={
        error ? (
          <p role="alert" className="app-error">
            {error}
          </p>
        ) : null
      }
    >
      {view.enabled ? (
        <ul className="app-list">
          {view.personas.map((p) => {
            // CR-02 W6-04 (CR2-R32.9): a `next` from the link first, else the persona's own (Expo Mode for the two staff roles).
            const sent = next ?? p.next;
            return (
              <li key={p.persona} className="app-card">
                <h2>{p.label}</h2>
                <p>{p.hint}</p>
                <form method="post" action="/api/auth/demo">
                  <input type="hidden" name="persona" value={p.persona} />
                  {sent ? <input type="hidden" name="next" value={sent} /> : null}
                  <button type="submit">{p.button}</button>
                </form>
              </li>
            );
          })}
        </ul>
      ) : null}
      {view.replaces ? <p className="app-muted">{view.replaces}</p> : null}

      {showPaste ? (
        <section id="paste" className="card pad demo-section demo-paste" aria-labelledby="demo-paste-h">
          <h2 id="demo-paste-h">{box.heading}</h2>
          <p>{box.sentence}</p>
          {pasteError ? (
            <p role="alert" className="app-error">
              {pasteError}
            </p>
          ) : null}
          {box.form?.action === "/api/demo/paste" ? (
            <form method="post" action="/api/demo/paste" className="demo-paste-form">
              <input type="hidden" name="intent" value="paste" />
              <label htmlFor="demo-paste-text">Chat text</label>
              <textarea id="demo-paste-text" name="text" rows={6} defaultValue={box.sample} spellCheck={false} />
              <button type="submit" className="btn primary">
                {box.form.button}
              </button>
            </form>
          ) : (
            <div className="demo-paste-form">
              <label htmlFor="demo-paste-text">Sample chat</label>
              <textarea id="demo-paste-text" rows={6} defaultValue={box.sample} readOnly spellCheck={false} />
              {box.form ? (
                <form method="post" action="/api/auth/demo">
                  <input type="hidden" name="persona" value="owner" />
                  <input type="hidden" name="next" value={DEMO_PASTE_NEXT} />
                  <button type="submit" className="btn primary">
                    {box.form.button}
                  </button>
                </form>
              ) : null}
              {box.elsewhere ? (
                <p>
                  <a href={box.elsewhere.href}>{box.elsewhere.label}</a>
                </p>
              ) : null}
            </div>
          )}
          {board ? <PasteStitch view={board} /> : null}
          {board?.canDraft ? (
            <form method="post" action="/api/demo/paste" className="demo-paste-draft">
              <input type="hidden" name="intent" value="draft" />
              <input type="hidden" name="importId" value={board.importId} />
              <button type="submit" className="btn line">
                Draft a reply
              </button>
            </form>
          ) : null}
        </section>
      ) : null}

      {who.kind === "copy" ? (
        <section id="time-travel" className="card pad demo-section" aria-labelledby="demo-clock-h">
          <h2 id="demo-clock-h">Time travel</h2>
          <TimeTravelPills offset={offset ?? undefined} back="/demo" titled={false} />
        </section>
      ) : null}

      <p className="app-muted">Everything in a demo copy is sample data. The AI is simulated, and nothing is ever sent to anyone.</p>
      <p>
        <a href="/signin">Sign in to your own workspace</a>
      </p>
    </AppPage>
  );
}
