// Contract: account mail, the one email the App may send, to a user about their own account (CR2-R2.11, CR2-R18). Implemented by
// zone ZA; used by ZA's password reset and ZJ's operator-issued reset. Decision D1 (owner, 2026-12-03): the owner arranges the
// email sender; until then the live adapter is a placeholder that refuses with AccountMailNotSetUp, and the reset page says so.
// It never carries a message to a contact (people, visitors, guardians): drafts are still only handed over (principle 1).
import { accountMailPort, checkAccountMail } from "./sender.ts";

export const ACCOUNT_MAIL_KINDS = ["password_reset"] as const;
export type AccountMailKind = (typeof ACCOUNT_MAIL_KINDS)[number];

export interface AccountMail {
  kind: AccountMailKind;
  /** The account's own email address. */
  to: string;
  subject: string;
  /** Plain text only. A link in it is the only secret, and it is never logged. */
  text: string;
}

/** A sender: the placeholder until the owner configures one, a Simulator outbox in development and demo copies. */
export interface AccountMailPort {
  kind: "placeholder" | "simulator" | "live";
  send(mail: AccountMail): Promise<void>;
}

/** Thrown by the placeholder sender: no email sender is set up for this site yet. */
export class AccountMailNotSetUp extends Error {
  constructor() {
    super("Email is not set up for this site yet.");
    this.name = "AccountMailNotSetUp";
  }
}

/** The live adapter until the owner arranges an email sender (D1). */
export const PLACEHOLDER_ACCOUNT_MAIL: AccountMailPort = {
  kind: "placeholder",
  send: async () => {
    throw new AccountMailNotSetUp();
  },
};

/** Built in W2-A6: checks the mail, then sends it through the process's sender (sender.ts; the placeholder until configured). */
export async function sendAccountMail(mail: AccountMail): Promise<void> {
  await accountMailPort().send(checkAccountMail(mail));
}
