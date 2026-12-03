// /signup (task 11.1). UNVERIFIED: Next.js is not installed here. Posts to /api/auth/signup, which redirects back with ?error=<code>.
// The one sign-up rule (CR2-R8.2, D5; W1-A2): while SIGNUP_OPEN is false the page shows a closed notice that says how to ask for
// an invite (by mail to the public contact when it is set) instead of the form. The words are signUpPageView in
// src/platform/auth/signup-page.ts (unit tested).
import { messageForCode } from "../../src/platform/auth/handlers.ts";
import { signUpPageView } from "../../src/platform/auth/signup-page.ts";
import { publicContactOrNull, signUpOpen } from "../../src/auth-server.ts";

export const dynamic = "force-dynamic";

type Search = { error?: string | string[] };

export default async function SignUpPage({ searchParams }: { searchParams?: Promise<Search> }) {
  const raw = (await searchParams)?.error;
  const error = messageForCode(Array.isArray(raw) ? raw[0] : raw);
  const open = signUpOpen();
  const view = signUpPageView({ open, contact: open ? null : publicContactOrNull() });
  const alert = error ? (
    <p className="auth-error" role="alert">
      {error}
    </p>
  ) : null;
  if (view.kind === "closed") {
    return (
      <main className="auth-page">
        <h1>{view.title}</h1>
        <p className="auth-lede">{view.lede}</p>
        {alert}
        <p>{view.invited}</p>
        <p>
          {view.contact ? (
            <>
              {view.ask} <a href={view.contact.href}>{view.contact.text}</a> {view.askAfter}
            </>
          ) : (
            view.ask
          )}
        </p>
        <p className="auth-switch">
          {view.links.map((l, i) => (
            <span key={l.href}>
              {i > 0 ? " · " : null}
              <a href={l.href}>{l.text}</a>
            </span>
          ))}
        </p>
      </main>
    );
  }
  return (
    <main className="auth-page">
      <h1>{view.title}</h1>
      <p className="auth-lede">{view.lede}</p>
      {alert}
      <form className="auth-form" method="post" action="/api/auth/signup">
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required maxLength={254} />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} />
          <span className="auth-hint">At least 10 characters. A longer phrase is safer.</span>
        </label>
        <label>
          Workspace name
          <input name="workspaceName" type="text" autoComplete="organization" maxLength={80} placeholder="My workspace" />
        </label>
        <button type="submit">Create account</button>
      </form>
      <p className="auth-switch">
        Already have an account? <a href="/signin">Sign in</a>
      </p>
    </main>
  );
}
