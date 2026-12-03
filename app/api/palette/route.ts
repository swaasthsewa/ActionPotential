// GET /api/palette?q= (CR-01 task 46.1, CR1-R47.1): the command palette's people search. JSON out
// ({ ok, people: [{ id, name, organisation }], latestEventId }). Session checked, limited to PALETTE_LIMIT_PER_MINUTE per
// session, read-only and scoped to the session's workspace through workspaceClient(). It never returns a contact detail: the
// store selects the id, name and organisation only, and paletteSearchAction copies just those three fields. A same-origin GET
// sends no Origin header, so instead of crossSite() the route refuses a browser's cross-site fetch by Sec-Fetch-Site.
// A workspace over its API limit gets apiLimitResponse (429 with Retry-After), never the signed-out 401 (CR2-R8.1, W1-A1).
// The logic is paletteRoute in src/views/palette.ts (unit tested) and the query is in src/views/palette-store.ts.
import { logFailure } from "../../../src/web-log.ts";
import { requireSession } from "../../../src/auth-server.ts";
import { apiLimitResponse, type ApiLimitRefusal } from "../../../src/api-limit.ts";
import { workspaceClient } from "../../../src/web-data.ts";
import { createRateLimiter } from "../../../src/platform/security/rate-limit.ts";
import { systemNow } from "../../../src/platform/clock/index.ts";
import { createPgPaletteStore } from "../../../src/views/palette-store.ts";
import { PALETTE_LIMIT_PER_MINUTE, isPaletteLimited, paletteRoute } from "../../../src/views/palette.ts";

export const dynamic = "force-dynamic";

// One limiter per Web process (AC-R32.3), keyed by the signed-in user and workspace.
const limiter = createRateLimiter(PALETTE_LIMIT_PER_MINUTE, 60_000, () => systemNow().getTime());

export async function GET(req: Request): Promise<Response> {
  const answer = await paletteRoute<ApiLimitRefusal>(
    {
      secFetchSite: req.headers.get("sec-fetch-site"),
      session: async () => {
        const gate = await requireSession();
        if (gate.ok) return { userId: gate.session.userId, workspaceId: gate.session.workspaceId };
        return gate.limited ? { limited: gate.limited } : null;
      },
      limiter,
      store: async () => createPgPaletteStore(await workspaceClient()),
      onError: (e) => logFailure("/api/palette", e),
    },
    new URL(req.url).searchParams.get("q"),
  );
  if (isPaletteLimited(answer)) return apiLimitResponse(answer.limited);
  return new Response(JSON.stringify(answer.body), {
    status: answer.status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...answer.headers },
  });
}
