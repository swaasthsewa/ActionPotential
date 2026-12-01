// GET /api/consent/export (task 24, AC-R12.6b): the owner downloads the Workspace's Ledger_Export as JSON.
// The export holds hashes, signatures and public keys only, no personal field (AC-R37.8). Logic in src/views/consent.ts.
import { logFailure } from "../../../../src/web-log.ts";
import { requireSession } from "../../../../src/auth-server.ts";
import { consentDeps } from "../../../../src/web-data.ts";
import { exportAction } from "../../../../src/views/consent.ts";
import { systemNow } from "../../../../src/platform/clock/index.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function GET(): Promise<Response> {
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  try {
    const result = await exportAction(gate.session.role, gate.session.workspaceId, (await consentDeps()).exporter, systemNow());
    if (!result.ok) return new Response(result.message, { status: result.status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    return new Response(result.body, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    logFailure("/api/consent/export", e);
    return see("/consent?check=unavailable");
  }
}
