// /invite/[token] (CR-01 task 52.2, original task 38; AC-R1.4a, AC-R1.5, AC-R25.4): the page an invited person opens. No
// sign-in needed: the token is the credential. It says which workspace invited which email with which role, then offers
// "Create account and join" and "Sign in and join", both posting to /api/invite/[token]. An unknown, expired, used or revoked
// link is refused with the reason. A signed-in visitor is asked to sign out first. UNVERIFIED: Next.js is not installed here.
// Logic: src/views/invite-accept.ts. Styles: app/auth.css and styles/pages/admin.css (.invite-*).
import "../../../styles/pages/admin.css";
import { requireSession } from "../../../src/auth-server.ts";
import { inviteStore } from "../../../src/web-data.ts";
import { logFailure } from "../../../src/web-log.ts";
import { hashToken } from "../../../src/platform/security/tokens.ts";
import { invitePageView, validInviteToken, type InviteLookup } from "../../../src/views/invite-accept.ts";

export const dynamic = "force-dynamic";

export default async function InvitePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams?: Promise<{ error?: string | string[] }> }) {
  const { token } = await params;
  const raw = (await searchParams)?.error;
  const errorCode = Array.isArray(raw) ? raw[0] : raw;
  let lookup: InviteLookup | null | "error" = null;
  if (validInviteToken(token)) {
    try {
      lookup = await (await inviteStore()).lookup(hashToken(token));
    } catch (e) {
      logFailure("/invite", e);
      lookup = "error";
    }
  }
  let signedIn = false;
  try {
    signedIn = (await requireSession()).ok;
  } catch (e) {
    // Without the auth database the page is shown as to someone signed out; the accept route checks again.
    logFailure("/invite session", e);
  }
  const view = invitePageView(token, lookup, signedIn, { error: errorCode });
  const open = view.open;
  return (
    <main className="auth-page invite-page">
      <h1>{view.title}</h1>
      <p className="auth-lede" role={view.state === "open" || view.state === "signed_in" ? undefined : "alert"}>
        {view.message}
      </p>
      {view.error ? (
        <p className="auth-error" role="alert">
          {view.error}
        </p>
      ) : null}
      {view.link ? (
        <p>
          <a className="btn primary" href={view.link.href}>
            {view.link.label}
          </a>
        </p>
      ) : null}
      {view.state === "signed_in" ? (
        <form method="post" action="/api/auth/signout">
          <button type="submit" className="btn primary">
            Sign out
          </button>
        </form>
      ) : null}
      {open ? (
        <>
          <p className="small muted invite-role">
            <strong>{open.roleLabel}:</strong> {open.roleHint}
          </p>
          {open.demoNote ? <p className="card pad tint-sun small">{open.demoNote}</p> : null}
          <section className="card pad invite-card" aria-labelledby="invite-signup-h">
            <h2 id="invite-signup-h">New to ActionPotential</h2>
            <form className="auth-form invite-form" method="post" action={open.action}>
              <input type="hidden" name="mode" value="signup" />
              <div className="field">
                <label htmlFor="invite-signup-email">Email</label>
                <input id="invite-signup-email" type="email" value={open.email} readOnly autoComplete="username" aria-describedby="invite-email-hint" />
                <p id="invite-email-hint" className="small muted">
                  The invite is for this email, so it cannot be changed here.
                </p>
              </div>
              <div className="field">
                <label htmlFor="invite-signup-password">Choose a password</label>
                <input
                  id="invite-signup-password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={open.passwordMin}
                  maxLength={open.passwordMax}
                  aria-describedby="invite-password-hint"
                />
                <p id="invite-password-hint" className="small muted">
                  At least {open.passwordMin} characters. A longer phrase is safer.
                </p>
              </div>
              <button type="submit" className="btn primary">
                Create account and join
              </button>
            </form>
          </section>
          <section className="card pad invite-card" aria-labelledby="invite-signin-h">
            <h2 id="invite-signin-h">Already have an account</h2>
            <form className="auth-form invite-form" method="post" action={open.action}>
              <input type="hidden" name="mode" value="signin" />
              <div className="field">
                <label htmlFor="invite-signin-password">Password for {open.email}</label>
                <input id="invite-signin-password" name="password" type="password" autoComplete="current-password" required maxLength={open.passwordMax} />
              </div>
              <button type="submit" className="btn line">
                Sign in and join
              </button>
            </form>
          </section>
        </>
      ) : null}
    </main>
  );
}
