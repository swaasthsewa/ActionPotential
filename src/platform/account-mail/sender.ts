// The account mail sender of this process (CR-02 task W2-A6; CR2-R18.1, CR2-R18.4, CR2-P1; decision D1). sendAccountMail in
// contracts.ts sends through the port configured here; until a process configures one it is PLACEHOLDER_ACCOUNT_MAIL, which
// refuses, so an unwired process can never send.
// Which sender a process gets is decided once, from the process's own settings, never per account (chooseAccountMailKind):
//   * the Simulator outbox (simulator.ts) when NODE_ENV is not production or SANDBOX_MODE is on: development, tests, CI and
//     every sandbox site, which is where demo copies live;
//   * the placeholder everywhere else, until the owner arranges a sender; then a live adapter is added behind the same port.
// It is not chosen per user (for example a demo user), because the reset page's answer depends on the sender: an answer that
// changed with the account would tell a stranger whether an address has an account.
import { ACCOUNT_MAIL_KINDS, PLACEHOLDER_ACCOUNT_MAIL, type AccountMail, type AccountMailPort } from "./contracts.ts";

export const ACCOUNT_MAIL_SUBJECT_MAX = 200;
export const ACCOUNT_MAIL_TEXT_MAX = 4000;
const EMAIL_SHAPE = /^[\x21-\x7e]+@[\x21-\x7e]+\.[\x21-\x7e]+$/;

export interface AccountMailSettings {
  nodeEnv: "development" | "test" | "production";
  sandboxMode: boolean;
}

/** The sender kind for a process. A live sender does not exist yet (D1), so "live" is never chosen here. */
export function chooseAccountMailKind(s: AccountMailSettings): "simulator" | "placeholder" {
  return s.nodeEnv !== "production" || s.sandboxMode ? "simulator" : "placeholder";
}

let configured: AccountMailPort | null = null;

/** Sets the process's sender (src/auth-server.ts, once). Null puts the placeholder back (tests). */
export function configureAccountMail(port: AccountMailPort | null): void {
  configured = port;
}

/** The process's sender: the configured one, or the placeholder. */
export function accountMailPort(): AccountMailPort {
  return configured ?? PLACEHOLDER_ACCOUNT_MAIL;
}

export class AccountMailInvalid extends Error {
  constructor(what: string) {
    super(`account mail refused: ${what}`);
    this.name = "AccountMailInvalid";
  }
}

/**
 * Checks a mail before any sender sees it: a known kind, one lower-case address (the account's own, as stored in users),
 * a one-line subject and plain text within the limits. The outbox checks the address against users again (0043).
 */
export function checkAccountMail(mail: AccountMail): AccountMail {
  if (!(ACCOUNT_MAIL_KINDS as readonly string[]).includes(mail.kind)) throw new AccountMailInvalid("kind");
  if (typeof mail.to !== "string" || mail.to.length > 254 || mail.to !== mail.to.toLowerCase() || mail.to.split("@").length !== 2 || !EMAIL_SHAPE.test(mail.to)) {
    throw new AccountMailInvalid("address");
  }
  if (typeof mail.subject !== "string" || mail.subject.length === 0 || mail.subject.length > ACCOUNT_MAIL_SUBJECT_MAX || /[\r\n]/.test(mail.subject)) {
    throw new AccountMailInvalid("subject");
  }
  if (typeof mail.text !== "string" || mail.text.length === 0 || mail.text.length > ACCOUNT_MAIL_TEXT_MAX) throw new AccountMailInvalid("text");
  return { kind: mail.kind, to: mail.to, subject: mail.subject, text: mail.text };
}
