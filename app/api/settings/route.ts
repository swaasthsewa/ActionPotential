// POST /api/settings (task 11.3): owner saves workspace settings from the Workspace tab of /admin (CR-01 task 52.1). It answers
// /admin?tab=workspace&saved=1 or &error=<code>. UNVERIFIED: Next.js is not installed here; the logic is in src/views/settings.ts.
import { logFailure } from "../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../src/auth-server.ts";
import { settingsStore } from "../../../src/web-data.ts";
import { WORKSPACE_SETTINGS_HREF, saveSettings } from "../../../src/views/settings.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const result = await saveSettings(await settingsStore(), gate.session, {
      name: field("name"),
      grievanceContact: field("grievanceContact"),
      consentNoticeDefault: field("consentNoticeDefault"),
      stallWindowDays: field("stallWindowDays"),
      timezone: field("timezone"),
    });
    return see(result.location);
  } catch (e) {
    logFailure("/api/settings", e);
    return see(`${WORKSPACE_SETTINGS_HREF}&error=unavailable`);
  }
}
