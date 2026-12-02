// POST /api/ops/signout (CR-01 task 56.2; CR1-R53.2): revokes the operator session, writes its ops_audit row and clears
// both ap_ops cookies. The logic is in src/ops/signin.ts.
import { CROSS_SITE_REFUSAL, opsCrossSite, opsSignOutRoute } from "../../../../src/ops/ops-server.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (opsCrossSite(req)) return new Response(CROSS_SITE_REFUSAL, { status: 403 });
  return opsSignOutRoute(req);
}
