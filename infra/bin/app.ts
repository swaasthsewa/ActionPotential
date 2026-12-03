// CDK entry. Owner-supplied values come from context: `cdk deploy -c budgetEmail=you@example.com -c budgetLimitUsd=40 ...`
// See docs/aws-setup.md for each value.
import * as cdk from "aws-cdk-lib";
import { ActionPotentialStack } from "../lib/action-potential-stack";

const app = new cdk.App();
const need = (key: string): string => {
  const v = app.node.tryGetContext(key);
  if (typeof v !== "string" || v === "") throw new Error(`missing context value ${key}; pass -c ${key}=... (see docs/aws-setup.md)`);
  return v;
};
const optional = (key: string): string | undefined => {
  const v = app.node.tryGetContext(key);
  return typeof v === "string" && v !== "" ? v : undefined;
};

// `cdk bootstrap` synthesises this app but needs no stack. If neither stack-only value is given,
// skip the stack with a warning. If only one is given, fail so synth/deploy stay strict.
if (optional("budgetEmail") === undefined && optional("budgetLimitUsd") === undefined) {
  console.warn(
    "No budgetEmail/budgetLimitUsd context: skipping ActionPotential stack (fine for `cdk bootstrap`). " +
      "For synth/deploy pass -c account=... -c budgetEmail=... -c budgetLimitUsd=... -c domain=... (see docs/aws-setup.md)",
  );
} else {
  new ActionPotentialStack(app, "ActionPotential", {
    env: { account: optional("account") ?? process.env.CDK_DEFAULT_ACCOUNT ?? need("account"), region: optional("region") ?? "ap-south-1" },
    alertEmail: need("budgetEmail"),
    budgetLimitUsd: Number(need("budgetLimitUsd")),
    domain: need("domain"),
    deployerPrincipalArn: optional("deployerPrincipalArn"),
    dbBackupDays: optional("dbBackupDays") === undefined ? undefined : Number(optional("dbBackupDays")),
    instanceType: optional("instanceType"),
    githubOidcProviderArn: optional("githubOidcProviderArn"),
  });
}
