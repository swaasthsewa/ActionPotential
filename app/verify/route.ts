// GET /verify (CR1-R40.2, original task 44): the public verifier lives on /trust#verify. A permanent redirect; no database.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(null, { status: 308, headers: { Location: "/trust#verify" } });
}
