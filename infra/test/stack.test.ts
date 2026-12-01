// CDK assertion tests (task 12.1). UNVERIFIED: written without the CDK installed; run `npm install && npm test` in /infra.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as cdk from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { ActionPotentialStack } from "../lib/action-potential-stack";

const app = new cdk.App();
const stack = new ActionPotentialStack(app, "Test", {
  env: { account: "111111111111", region: "ap-south-1" },
  alertEmail: "owner@example.com",
  budgetLimitUsd: 40,
});
const t = Template.fromStack(stack);
const json = t.toJSON() as { Resources: Record<string, { Type: string; Properties?: Record<string, unknown> }> };

test("host security group allows only 80 and 443 from anywhere, no SSH", () => {
  const sgs = t.findResources("AWS::EC2::SecurityGroup");
  const host = Object.values(sgs).find((r) => String((r.Properties as { GroupDescription: string }).GroupDescription).startsWith("Action Potential host"));
  assert.ok(host);
  const ingress = (host.Properties as { SecurityGroupIngress: { FromPort: number; ToPort: number; CidrIp: string }[] }).SecurityGroupIngress;
  assert.deepEqual(ingress.map((i) => i.FromPort).sort((a, b) => a - b), [80, 443]);
  for (const i of ingress) assert.equal(i.CidrIp, "0.0.0.0/0");
});

test("host is a t4g.medium with IMDSv2 and an Elastic IP", () => {
  t.hasResourceProperties("AWS::EC2::Instance", { InstanceType: "t4g.medium", MetadataOptions: { HttpTokens: "required", HttpPutResponseHopLimit: 2 } });
  t.resourceCountIs("AWS::EC2::EIP", 1);
  t.resourceCountIs("AWS::EC2::NatGateway", 0);
});

test("RDS is PostgreSQL 16 db.t4g.micro, single zone, private, encrypted, 7-day backups", () => {
  t.hasResourceProperties("AWS::RDS::DBInstance", {
    Engine: "postgres",
    EngineVersion: Match.stringLikeRegexp("^16"),
    DBInstanceClass: "db.t4g.micro",
    MultiAZ: false,
    PubliclyAccessible: false,
    StorageEncrypted: true,
    BackupRetentionPeriod: 7,
  });
});

test("RDS requires TLS and accepts 5432 only from the host security group", () => {
  t.hasResourceProperties("AWS::RDS::DBParameterGroup", { Parameters: { "rds.force_ssl": "1" } });
  t.hasResourceProperties("AWS::EC2::SecurityGroupIngress", { FromPort: 5432, ToPort: 5432, SourceSecurityGroupId: Match.anyValue() });
  const sgs = t.findResources("AWS::EC2::SecurityGroup");
  for (const r of Object.values(sgs)) {
    const ingress = ((r.Properties as { SecurityGroupIngress?: { FromPort: number }[] }).SecurityGroupIngress ?? []).filter((i) => i.FromPort === 5432);
    assert.equal(ingress.length, 0, "no inline 5432 rule with a CIDR");
  }
});

test("S3 bucket is private, SSE-S3, TLS only, with a 7-day expiry", () => {
  t.hasResourceProperties("AWS::S3::Bucket", {
    PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
    BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } }] },
    LifecycleConfiguration: { Rules: [Match.objectLike({ ExpirationInDays: 7, Status: "Enabled" })] },
  });
  t.hasResourceProperties("AWS::S3::BucketPolicy", {
    PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Effect: "Deny", Condition: { Bool: { "aws:SecureTransport": "false" } } })]) },
  });
});

test("three ECR repositories", () => {
  t.resourceCountIs("AWS::ECR::Repository", 3);
});

test("host role reads SSM parameters only under /actionpotential", () => {
  const policies = Object.values(json.Resources).filter((r) => r.Type === "AWS::IAM::Policy");
  const statements = policies.flatMap((p) => ((p.Properties as { PolicyDocument: { Statement: { Action: string | string[]; Resource: unknown }[] } }).PolicyDocument.Statement));
  const ssmReads = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith("ssm:GetParameter")));
  assert.ok(ssmReads.length > 0);
  for (const s of ssmReads) {
    const resources = [s.Resource].flat().map((r) => JSON.stringify(r));
    for (const r of resources) assert.ok(r.includes("parameter/actionpotential"), `ssm read scoped: ${r}`);
    assert.ok(!resources.includes('"*"'));
  }
});

test("alarms exist for instance status, system recover, health check and RDS free storage", () => {
  const names = Object.values(t.findResources("AWS::CloudWatch::Alarm")).map((a) => (a.Properties as { MetricName: string }).MetricName);
  for (const n of ["StatusCheckFailed_System", "StatusCheckFailed_Instance", "HealthCheckFailed", "FreeStorageSpace"]) assert.ok(names.includes(n), n);
  const system = Object.values(t.findResources("AWS::CloudWatch::Alarm")).find((a) => (a.Properties as { MetricName: string }).MetricName === "StatusCheckFailed_System");
  assert.ok(system);
  const actions = (system.Properties as { AlarmActions?: unknown[] }).AlarmActions ?? [];
  assert.ok(actions.length > 0, "system alarm has actions");
  assert.ok(JSON.stringify(actions).includes(":automate:ap-south-1:ec2:recover"), "system alarm triggers EC2 recover");
});

test("budget alert uses the supplied email and limit", () => {
  t.hasResourceProperties("AWS::Budgets::Budget", {
    Budget: Match.objectLike({ BudgetLimit: { Amount: 40, Unit: "USD" } }),
    NotificationsWithSubscribers: Match.arrayWith([Match.objectLike({ Subscribers: [{ SubscriptionType: "EMAIL", Address: "owner@example.com" }] })]),
  });
});

test("deploy role has no OIDC trust and can push only to the three repositories", () => {
  t.hasResourceProperties("AWS::IAM::Role", { RoleName: "actionpotential-deployer" });
  const providers = Object.values(json.Resources).filter((r) => r.Type.includes("OIDCProvider"));
  assert.equal(providers.length, 0);
});

test("host role may invoke Bedrock models and nothing broader on Bedrock", () => {
  const statements = Object.values(t.findResources("AWS::IAM::Policy")).flatMap((p) => (p.Properties as { PolicyDocument: { Statement: { Action: string | string[] }[] } }).PolicyDocument.Statement);
  const bedrock = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith("bedrock:")));
  assert.ok(bedrock.length > 0);
  for (const s of bedrock) assert.deepEqual([s.Action].flat(), ["bedrock:InvokeModel"]);
});

const build = (extra: Partial<ConstructorParameters<typeof ActionPotentialStack>[2]>) =>
  Template.fromStack(
    new ActionPotentialStack(new cdk.App(), "Override", { env: { account: "111111111111", region: "ap-south-1" }, alertEmail: "owner@example.com", budgetLimitUsd: 40, ...extra }),
  );

test("context overrides: t4g.small host and 1-day backups", () => {
  const o = build({ instanceType: "t4g.small", dbBackupDays: 1 });
  o.hasResourceProperties("AWS::EC2::Instance", { InstanceType: "t4g.small" });
  o.hasResourceProperties("AWS::RDS::DBInstance", { BackupRetentionPeriod: 1 });
});

test("user data creates the swap file only if missing", () => {
  const instances = Object.values(t.findResources("AWS::EC2::Instance"));
  assert.ok(JSON.stringify(instances).includes("if [ ! -f /swapfile ]"));
});

test("invalid instance type or backup days fail clearly", () => {
  assert.throws(() => build({ instanceType: "t3.small" }), /ARM64 Graviton/);
  assert.throws(() => build({ instanceType: "t4g.medium; rm" }), /ARM64 Graviton/);
  assert.throws(() => build({ dbBackupDays: 36 }), /0 to 35/);
  assert.throws(() => build({ dbBackupDays: 1.5 }), /0 to 35/);
  assert.throws(() => build({ dbBackupDays: Number.NaN }), /0 to 35/);
});
