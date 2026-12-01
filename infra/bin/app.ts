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

new ActionPotentialStack(app, "ActionPotential", {
  env: { account: need("account"), region: optional("region") ?? "ap-south-1" },
  alertEmail: need("budgetEmail"),
  budgetLimitUsd: Number(need("budgetLimitUsd")),
  deployerPrincipalArn: optional("deployerPrincipalArn"),
});
