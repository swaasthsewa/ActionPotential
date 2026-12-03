// The words of /signup and /signin under the one sign-up rule (CR2-R8.2, D5 = A; W1-A2). Pure: no I/O, no React. The pages
// pass signUpOpen() and publicContactOrNull() from src/auth-server.ts; POST /api/auth/signup follows the same rule
// (handleSignUp in ./handlers.ts). /pricing reads the same setting through src/views/pricing.ts.
//   - Open: /signup shows the form and /signin offers "Create an account".
//   - Closed: /signup shows a notice that says how to ask for an invite (by mail to the site's public contact when it is set),
//     and /signin offers "Ask for an invite" instead, which opens that notice.

export interface ContactLink {
  text: string;
  href: string;
}

export type SignUpPageView =
  | { kind: "open"; title: string; lede: string }
  | {
      kind: "closed";
      title: string;
      lede: string;
      /** How a person who was invited to a workspace gets in. */
      invited: string;
      /** How to ask for a workspace of your own: before the contact link, or the whole sentence when there is no contact. */
      ask: string;
      /** A mailto: link to the site's public contact, or null when PUBLIC_CONTACT_EMAIL is not set. */
      contact: ContactLink | null;
      /** The words after the contact link (empty without one). */
      askAfter: string;
      links: ContactLink[];
    };

export const SIGNUP_OPEN_TITLE = "Create your account";
export const SIGNUP_CLOSED_TITLE = "Sign-up is closed for now";
/** The subject line of the invite request mail. */
export const INVITE_SUBJECT = "Invite request";

export function signUpPageView(input: { open: boolean; contact: string | null }): SignUpPageView {
  if (input.open) {
    return { kind: "open", title: SIGNUP_OPEN_TITLE, lede: "You become the owner of a new workspace. It starts in Sandbox mode, so nothing is sent to anyone." };
  }
  const contact = input.contact ? { text: input.contact, href: `mailto:${input.contact}?subject=${encodeURIComponent(INVITE_SUBJECT)}` } : null;
  return {
    kind: "closed",
    title: SIGNUP_CLOSED_TITLE,
    lede: "New accounts are by invitation for now. You can try the demo without an account.",
    invited: "If a workspace owner invited you, open the invite link they gave you. It lets you set your password.",
    ask: contact ? "To ask for a workspace of your own, write to" : "To ask for a workspace of your own, ask the person who runs this site. Its contact address is not set yet.",
    contact,
    askAfter: contact ? "with your name and your business." : "",
    links: [
      { text: "Try the demo", href: "/demo" },
      { text: "Sign in", href: "/signin" },
    ],
  };
}

/** The line under the /signin form: "Create an account" only while sign-up is open (CR2-R8.2). */
export function signInSwitch(open: boolean): { lead: string; link: ContactLink } {
  return open ? { lead: "New here?", link: { text: "Create an account", href: "/signup" } } : { lead: "New here? Sign-up is by invitation for now.", link: { text: "Ask for an invite", href: "/signup" } };
}
