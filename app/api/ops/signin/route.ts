// POST /api/ops/signin (CR-01 task 56.2; CR1-R53.1, CR1-R53.2). The checks and their order are in src/ops/signin.ts.
import { CROSS_SITE_REFUSAL, opsCrossSite, opsSignInRoute } from "../../../../src/ops/ops-server.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (opsCrossSite(req)) return new Response(CROSS_SITE_REFUSAL, { status: 403 });
  return opsSignInRoute(req);
}
