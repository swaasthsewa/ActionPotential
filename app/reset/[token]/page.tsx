// /reset/[token]: the reset link (CR-02 task W2-A6; CR2-R18.3). UNVERIFIED: Next.js is not installed here. No sign-in needed:
// the token is the credential. An open link shows the account's email and a new-password field (the sign-up rules) posting to
// /api/auth/reset/use with the token in the body; a used, expired or unknown link says why and offers a new one. The page
// sends no Referer, so the token in its path does not travel with a click. Logic: resetLinkView in src/platform/auth/reset.ts.
// Styles: app/auth.css.
import { resetStore } from "../../../src/auth-server.ts";
import { hashToken } from "../../../src/platform/security/tokens.ts";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "../../../src/platform/auth/password.ts";
import { isResetToken, RESET_REQUEST_PATH, resetLinkView, type ResetStatus } from "../../../src/platform/auth/reset.ts";
import { logFailure } from "../../../src/web-log.ts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose a new password · ActionPotential", referrer: "no-referrer" as const, robots: { index: false, follow: false } };

export default async function ResetLinkPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams?: Promise<{ error?: string | string[] }> }) {
  const { token } = await params;
  const raw = (await searchParams)?.error;
  let lookup: { status: ResetStatus; email: string | null } | null | "error" = null;
  if (isResetToken(token)) {
    try {
      lookup = await (await resetStore()).status(hashToken(token));
    } catch (e) {
      logFailure("/reset", e);
      lookup = "error";
    }
  }
  const view = resetLinkView(token, lookup, { error: Array.isArray(raw) ? raw[0] : raw });
  return (
    <main className="auth-page">
      <h1>{view.state === "open" ? "Choose a new password" : "This reset link does not work"}</h1>
      {view.message ? (
        <p className="auth-lede" role="alert">
          {view.message}
        </p>
      ) : (
        <p className="auth-lede">Saving the new password signs this account out on every device. Then sign in with the new password.</p>
      )}
      {view.error ? (
        <p className="auth-error" role="alert">
          {view.error}
        </p>
      ) : null}
      {view.state === "open" && view.token ? (
        <form className="auth-form" method="post" action="/api/auth/reset/use">
          <input type="hidden" name="token" value={view.token} />
          <label>
            Email
            <input type="email" value={view.email ?? ""} readOnly autoComplete="username" />
          </label>
          <label>
            New password
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              aria-describedby="reset-password-hint"
            />
          </label>
          <p id="reset-password-hint" className="small muted">
            At least {PASSWORD_MIN_LENGTH} characters. A longer phrase is safer.
          </p>
          <button type="submit">Save the new password</button>
        </form>
      ) : (
        <p>
          <a className="btn primary" href={RESET_REQUEST_PATH}>
            Ask for a new reset link
          </a>
        </p>
      )}
      <p className="auth-switch">
        <a href="/signin">Back to sign in</a>
      </p>
    </main>
  );
}
