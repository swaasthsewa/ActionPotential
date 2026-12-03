// The operator session check behind every /ops page and /api/ops route (CR1-R53.2, CR1-R53.7), pure so it is unit tested.
// src/ops/ops-server.ts wraps it as requireOperator() for pages and operatorForRoute() for route handlers.
//
// It reads only the `ap_ops` token, never the workspace session: a workspace member is signed out here. A session is
// refused when it is missing, revoked, past expires_at, idle for 30 minutes or 8 hours old (sessionState), or when its
// operator was disabled. An idle or expired session is also revoked, so it cannot come back if the clock moves.
// A session in use has last_seen_at moved to now.
import { clearOpsSessionCookies, hashOpsToken, opsTokenFromCookieHeader, sessionState } from "./session-rules.ts";
import { OPS_SIGNIN_PATH, opsZoneGate, type OpsResponse, type OpsZoneSettings } from "./signin.ts";
import type { OpsAuthStore } from "./auth-store.ts";

export interface OperatorSession {
  operatorId: string;
  email: string;
  sessionId: string;
}

export interface OperatorGateDeps extends OpsZoneSettings {
  store: Pick<OpsAuthStore, "resolveSession" | "touchSession" | "closeSession">;
  now: () => Date;
}

export type OperatorGateResult = { ok: true; operator: OperatorSession } | { ok: false; response: OpsResponse };

const SIGN_IN: OpsResponse = { status: 303, location: OPS_SIGNIN_PATH, setCookies: clearOpsSessionCookies() };
const ENDED: OpsResponse = { status: 303, location: `${OPS_SIGNIN_PATH}?notice=session_ended`, setCookies: clearOpsSessionCookies() };

export async function operatorGate(deps: OperatorGateDeps, req: { cookieHeader: string | null; ip: string | null }): Promise<OperatorGateResult> {
  const gate = opsZoneGate(deps, req.ip);
  if (gate) return { ok: false, response: gate };
  const token = opsTokenFromCookieHeader(req.cookieHeader);
  if (token === null) return { ok: false, response: SIGN_IN };
  const s = await deps.store.resolveSession(hashOpsToken(token));
  if (s === null || s.disabled) return { ok: false, response: SIGN_IN };
  const now = deps.now();
  const nowMs = now.getTime();
  const state = nowMs >= s.expiresAt.getTime() ? "expired" : sessionState({ createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, nowMs });
  if (state !== "ok") {
    await deps.store.closeSession(s.sessionId, now);
    return { ok: false, response: ENDED };
  }
  await deps.store.touchSession(s.sessionId, now);
  return { ok: true, operator: { operatorId: s.operatorId, email: s.email, sessionId: s.sessionId } };
}
