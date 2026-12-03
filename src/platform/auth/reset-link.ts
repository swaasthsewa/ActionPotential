// The reset link's shape (CR-02 task W2-A6; CR2-R18.2, CR2-R18.3). Pure and free of server code, so a browser copy island
// (the /admin Members and /ops Workspaces "Make a reset link" result, owned by zone ZJ) can import it as well as the server.
// An issued link travels once from the issuing route to the issuer's page in the URL fragment (#reset=<token>), which the
// browser never sends to a server, as the invite link does (src/views/invite-link.ts).

export const RESET_PATH = "/reset/";
export const RESET_REQUEST_PATH = "/reset/request";
/** The fragment key that carries a new issued reset token to the copy island. */
export const RESET_FRAGMENT_KEY = "reset";
/** 32 random bytes as base64url: 43 characters. */
export const RESET_TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;
/** How long a link works (the table check in migration 0043 says the same). */
export const RESET_MINUTES = 30;

export const isResetToken = (v: unknown): v is string => typeof v === "string" && RESET_TOKEN_SHAPE.test(v);

/** The link a person opens. The origin is the site's own: APP_BASE_URL for mail, the issuer's browser origin for issued links. */
export const resetLink = (origin: string, token: string): string => `${origin.replace(/\/+$/, "")}${RESET_PATH}${token}`;

/** Reads "#reset=<token>" from a URL fragment; null for anything that is not one token of the right shape. */
export function resetTokenFromHash(hash: string | null | undefined): string | null {
  const m = /^#?reset=([^&]*)$/.exec(hash ?? "");
  return m && isResetToken(m[1]) ? m[1] : null;
}
