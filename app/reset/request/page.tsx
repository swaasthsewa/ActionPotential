// /reset/request: "Forgot password" (CR-02 task W2-A6; CR2-R18.1, CR2-R18.4). UNVERIFIED: Next.js is not installed here.
// Takes an email and posts to /api/auth/reset/request, which answers here with a fixed ?done= or ?error= code. Every answer
// is the same whether or not the address has an account; while this site has no email sender, every answer is the "not set
// up" words (src/platform/auth/reset.ts). Styles: app/auth.css.
import { requestDoneText, requestErrorText } from "../../../src/platform/auth/reset.ts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reset your password · ActionPotential" };

type Search = { done?: string | string[]; error?: string | string[] };

export default async function ResetRequestPage({ searchParams }: { searchParams?: Promise<Search> }) {
  const params = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const done = requestDoneText(first(params?.done));
  const error = requestErrorText(first(params?.error));
  return (
    <main className="auth-page">
      <h1>Reset your password</h1>
      <p className="auth-lede">Enter the email address you sign in with. If it has an account and this site can send email, a link goes to that address. It works once, for 30 minutes.</p>
      {done ? (
        <p className="auth-lede" role="status">
          {done}
        </p>
      ) : null}
      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}
      <form className="auth-form" method="post" action="/api/auth/reset/request">
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required maxLength={254} />
        </label>
        <button type="submit">Send the reset link</button>
      </form>
      <p className="auth-switch">
        No mail, or no email sender on this site? A workspace owner can make a reset link for you from Admin. <a href="/signin">Back to sign in</a>
      </p>
    </main>
  );
}
