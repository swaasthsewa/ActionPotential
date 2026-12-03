// The Simulator account mail sender (CR-02 task W2-A6; CR2-R18.4; decision D1): it writes each mail to account_mail_outbox
// (migration 0043) through account_mail_outbox_add, the outbox's only writer, which refuses an address that is not an
// account's own. Nothing leaves the database. Used in development, tests and sandbox sites (chooseAccountMailKind in
// sender.ts). The client is the ap_web_login auth pool (AUTH_DATABASE_URL), which autocommits each call.
import type { AccountMailPort } from "./contracts.ts";

export interface OutboxClient {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

export function createSimulatorAccountMail(client: OutboxClient): AccountMailPort {
  return {
    kind: "simulator",
    send: async (mail) => {
      await client.query("SELECT account_mail_outbox_add($1::text, $2::text, $3::text, $4::text)", [mail.to, mail.kind, mail.subject, mail.text]);
    },
  };
}
