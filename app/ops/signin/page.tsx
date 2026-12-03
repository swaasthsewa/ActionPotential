// /ops/signin (CR-01 task 56.2; CR1-R53.1). Posts to /api/ops/signin, which redirects back with a fixed ?error= or ?notice=
// code; the text comes from src/ops/signin.ts, so nothing from the URL is shown. There is no link here to the workspace
// sign-in and none from any page to this one (CR1-R53.4).
import { requireOpsZone } from "../../../src/ops/ops-server.ts";
import { opsErrorMessage, opsNoticeMessage } from "../../../src/ops/signin.ts";

export const dynamic = "force-dynamic";

type Search = { error?: string | string[]; notice?: string | string[] };

export default async function OpsSignInPage({ searchParams }: { searchParams?: Promise<Search> }) {
  requireOpsZone();
  const params = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const error = opsErrorMessage(first(params?.error));
  const notice = opsNoticeMessage(first(params?.notice));
  return (
    <main className="auth-page">
      <h1>Operator sign-in</h1>
      <p className="auth-lede">For operators of this service only. Enter your email, your password and the 6-digit code from your authenticator app.</p>
      {notice ? (
        <p className="auth-lede" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}
      <form className="auth-form" method="post" action="/api/ops/signin">
        <label>
          Email
          <input name="email" type="email" autoComplete="username" required maxLength={254} />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required maxLength={128} />
        </label>
        <label>
          Code from your authenticator app
          <input name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required minLength={6} maxLength={6} />
        </label>
        <button type="submit">Sign in</button>
      </form>
    </main>
  );
}
