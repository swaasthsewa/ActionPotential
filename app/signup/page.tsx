// /signup (task 11.1). UNVERIFIED: Next.js is not installed here. Posts to /api/auth/signup, which redirects back with ?error=<code>.
import { messageForCode } from "../../src/platform/auth/handlers.ts";

type Search = { error?: string | string[] };

export default async function SignUpPage({ searchParams }: { searchParams?: Promise<Search> }) {
  const raw = (await searchParams)?.error;
  const error = messageForCode(Array.isArray(raw) ? raw[0] : raw);
  return (
    <main className="auth-page">
      <h1>Create your account</h1>
      <p className="auth-lede">You become the owner of a new workspace. It starts in Sandbox mode, so nothing is sent to anyone.</p>
      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}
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
