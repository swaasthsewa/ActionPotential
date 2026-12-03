// ComposerPanel (CR-02 W2-B4; CR2-R19.1): the manual composer with its server-side read, for any signed-in page. A server
// component: it reads the person's purposes x channels (loadComposeOptions) and their own sources on the workspace client,
// builds the view and renders the client island (composer.tsx). For the person page (zone ZC, W2-C5):
//   <ComposerPanel workspaceId={session.workspaceId} personId={id} back={`/people/${id}`} error={composeErrorMessage(first(q?.error))} />
// and show composeNoticeMessage(first(q?.done)) after a Save. Props:
//   workspaceId  the session's workspace.
//   personId     the person the draft is for (a uuid); an unknown person renders a plain "not found" line.
//   back         the page's own path ("/people/<id>", "/approvals/compose" or "/approvals"); the Save redirect returns there.
//   error        optional words for a `?error=compose_<code>` redirect.
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient } from "../../src/web-data.ts";
import { loadWorkspaceContext } from "../../src/modules/scheduler-jobs/pg-store.ts";
import { loadComposeOptions } from "../../src/modules/drafts/compose-options.ts";
import { CHANNEL_LABELS, PURPOSE_LABELS } from "../../src/views/approvals.ts";
import { composerView, type ComposerView } from "../../src/views/composer.ts";
import { Composer } from "./composer.tsx";

export interface ComposerPanelProps {
  workspaceId: string;
  personId: string;
  back: string;
  error?: string | null;
}

export async function ComposerPanel({ workspaceId, personId, back, error }: ComposerPanelProps) {
  let view: ComposerView | null = null;
  try {
    const client = await workspaceClient();
    const { clockOffsetDays } = await loadWorkspaceContext(client, workspaceId);
    view = composerView(await loadComposeOptions(client, { workspaceId, clockOffsetDays }, personId), { purposes: PURPOSE_LABELS, channels: CHANNEL_LABELS }, back);
  } catch (e) {
    logFailure("draft composer", e);
    return (
      <p className="app-error" role="alert">
        The message composer could not be loaded. Nothing was changed. Try again later.
      </p>
    );
  }
  if (!view) {
    return <p className="app-error">That person could not be found in this workspace, so no message can be drafted.</p>;
  }
  return <Composer view={view} error={error ?? null} />;
}
