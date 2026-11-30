// /signin (task 11.1). UNVERIFIED: Next.js is not installed here. Posts to /api/auth/signin, which redirects back with ?error=<code>.
import { messageForCode } from "../../src/platform/auth/handlers.ts";

type Search = { error?: string | string[] };

export default async function SignInPage({ searchParams }: { searchParams?: Promise<Search> }) {
  const raw = (await searchParams)?.error;
  const error = messageForCode(Array.isArray(raw) ? raw[0] : raw);
  return (
    <main className="auth-page">
      <h1>Sign in</h1>
      <p className="auth-lede">Sign in with your email and password. There is no email link, because ActionPotential sends no email.</p>
      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}
      <form className="auth-form" method="post" action="/api/auth/signin">
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required maxLength={254} />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required maxLength={128} />
        </label>
        <button type="submit">Sign in</button>
      </form>
      <p className="auth-switch">
        New here? <a href="/signup">Create an account</a>
      </p>
    </main>
  );
}
