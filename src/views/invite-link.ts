// The invite link's shape (CR-01 task 52.2, AC-R1.4a). Pure and free of server code, so the browser copy island
// (components/admin/invite-link.tsx) can import it as well as the server views.

export const INVITE_PATH = "/invite/";
/** The fragment key that carries a new invite token from POST /api/admin/invites to the copy island. */
export const INVITE_FRAGMENT_KEY = "invite";
/** newToken() gives 16 random bytes as base64url: 22 characters. */
export const INVITE_TOKEN_SHAPE = /^[A-Za-z0-9_-]{22}$/;

/** The link an invitee opens. The origin is the owner's own, read in the browser. */
export const inviteLink = (origin: string, token: string): string => `${origin.replace(/\/+$/, "")}${INVITE_PATH}${token}`;

/** Reads "#invite=<token>" from a URL fragment; null for anything that is not one token of the right shape. */
export function inviteTokenFromHash(hash: string | null | undefined): string | null {
  const m = /^#?invite=([^&]*)$/.exec(hash ?? "");
  return m && INVITE_TOKEN_SHAPE.test(m[1]) ? m[1] : null;
}
