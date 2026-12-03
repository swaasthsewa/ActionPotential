// /signin (task 11.1). UNVERIFIED: Next.js is not installed here. Posts to /api/auth/signin, which redirects back with ?error=<code>.
// "Create an account" shows only while SIGNUP_OPEN is true; while it is false the line offers "Ask for an invite", which opens
// the closed /signup notice (CR2-R8.2, D5; signInSwitch in src/platform/auth/signup-page.ts). "Forgot password" opens
// /reset/request (CR-02 W2-A6, CR2-R18.1).
import { messageForCode, noticeForCode, safeNext } from "../../src/platform/auth/handlers.ts";
import { signInSwitch } from "../../src/platform/auth/signup-page.ts";
import { signUpOpen } from "../../src/auth-server.ts";
import { RESET_REQUEST_PATH } from "../../src/platform/auth/reset-link.ts";

export const dynamic = "force-dynamic";

type Search = { error?: string | string[]; notice?: string | string[]; next?: string | string[] };

export default async function SignInPage({ searchParams }: { searchParams?: Promise<Search> }) {
  const params = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const error = messageForCode(first(params?.error));
  const notice = noticeForCode(first(params?.notice));
  const next = safeNext(first(params?.next));
  const newHere = signInSwitch(signUpOpen());
  return (
    <main className="auth-page">
      <h1>Sign in</h1>
      <p className="auth-lede">Sign in with your email and password.</p>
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
      <form className="auth-form" method="post" action="/api/auth/signin">
        {next ? <input type="hidden" name="next" value={next} /> : null}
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
        <a href={RESET_REQUEST_PATH}>Forgot password</a>
      </p>
      <p className="auth-switch">
        {newHere.lead} <a href={newHere.link.href}>{newHere.link.text}</a>
      </p>
    </main>
  );
}
