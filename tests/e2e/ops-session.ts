// Operator sign-in for the /ops specs (CR-01 tasks 56.2, 59.1, 59.2; CR1-R53.1). Each test and viewport signs in with its own
// operator email, `ops-e2e-<name>-<project>@example.com`, all on OPS_ALLOWED_EMAILS in the e2e job, so parallel tests never
// share a TOTP step or a rate-limit count. The codes are computed with src/ops/totp.ts.
import type { Page, TestInfo } from "@playwright/test";
import { ensureOperator } from "./ops-db.ts";
import { totpAt } from "../../src/ops/totp.ts";

export const operatorEmailFor = (name: string, info: TestInfo): string => `ops-e2e-${name}-${info.project.name}@example.com`;

/** Fills and sends the operator sign-in form. */
export async function opsSignIn(page: Page, email: string, password: string, code: string): Promise<void> {
  await page.goto("/ops/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByLabel("Code from your authenticator app").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Makes (or resets) the operator `name` for this viewport, signs it in and waits for /ops. Returns its email. */
export async function signInOperator(page: Page, name: string, info: TestInfo): Promise<string> {
  const op = await ensureOperator(operatorEmailFor(name, info));
  await opsSignIn(page, op.email, op.password, totpAt(op.secret, Date.now()));
  await page.waitForURL((u) => u.pathname === "/ops");
  return op.email;
}
