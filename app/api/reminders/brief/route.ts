// POST /api/reminders/brief (CR-02 W2-D4; CR2-R21.3, CR2-R21.4; D3 = A): the owner saves the morning brief settings from the
// /admin section (components/today/morning-brief-settings.tsx). Owner session only. A new webhook URL is vetted (https, the
// standard port, no credentials, every DNS address public) and sealed under a key derived from CONSENT_MASTER_KEY before it is
// stored; it is never logged and never shown back. Answers 303 to /admin?tab=integrations with ?brief= or ?brief_error=
// (src/views/today-brief.ts). UNVERIFIED: Next.js is not installed here; the logic is briefSaveAction (unit tested).
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { logFailure } from "../../../../src/web-log.ts";
import { masterKey, workspaceClient } from "../../../../src/web-data.ts";
import { createPgBriefSettingsStore } from "../../../../src/modules/scheduler-jobs/brief-pg-store.ts";
import { sealWebhookUrl } from "../../../../src/modules/scheduler-jobs/brief.ts";
import { vetWebhookUrl } from "../../../../src/modules/scheduler-jobs/ssrf.ts";
import { systemLookup } from "../../../../src/modules/scheduler-jobs/webhook.ts";
import { briefLocation, briefSaveAction } from "../../../../src/views/today-brief.ts";
import { formOf, see } from "../_lib/deps.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const session = gate.session;
  const form = await formOf(req);
  try {
    const store = createPgBriefSettingsStore(await workspaceClient());
    const location = await briefSaveAction(form, {
      role: session.role,
      current: () => store.get(session.workspaceId),
      vet: (url) => vetWebhookUrl(url, systemLookup),
      seal: (url) => sealWebhookUrl(masterKey(), session.workspaceId, url),
      save: (next) => store.save(session.workspaceId, session.memberId, next),
      // The error's name only: a message could quote the address.
      onFailure: (e) => logFailure("/api/reminders/brief", new Error(e instanceof Error ? e.name : "error")),
    });
    return see(location);
  } catch (e) {
    logFailure("/api/reminders/brief", new Error(e instanceof Error ? e.name : "error"));
    return see(briefLocation({ error: "failed" }));
  }
}
