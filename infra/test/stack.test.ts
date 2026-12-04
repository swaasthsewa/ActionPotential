// CDK assertion tests (task 12.1: AC-R47.1-5, AC-R47.7, AC-R47.8, AC-R47.12, AC-R47.13, AC-R47.15; GitHub deploy role, task 12.3: AC-R47.9). Run `npm install && npm test` in /infra.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as cdk from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { ActionPotentialStack, COMPOSE_SHA256, COMPOSE_URL } from "../lib/action-potential-stack";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const app = new cdk.App();
const stack = new ActionPotentialStack(app, "Test", {
  env: { account: "111111111111", region: "ap-south-1" },
  alertEmail: "owner@example.com",
  budgetLimitUsd: 40,
  domain: "app.example.com",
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

test("S3 bucket is private, SSE-S3, TLS only, with a 7-day expiry of raw/ uploads (CR2-R37.1)", () => {
  t.hasResourceProperties("AWS::S3::Bucket", {
    PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
    BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } }] },
    LifecycleConfiguration: {
      Rules: [
        { Id: "expire-raw-uploads", Prefix: "raw/", ExpirationInDays: 7, Status: "Enabled" },
        { Id: "abort-incomplete-multipart", AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 }, Status: "Enabled" },
      ],
    },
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

type Statement = { Effect: string; Action: string | string[]; Resource?: unknown; Principal?: Record<string, unknown>; Condition?: Record<string, Record<string, unknown>> };
const roleLogicalId = (tpl: Template, roleName: string): string => {
  const entry = Object.entries(tpl.findResources("AWS::IAM::Role")).find(([, r]) => (r.Properties as { RoleName?: string }).RoleName === roleName);
  assert.ok(entry, roleName);
  return entry[0];
};
const statementsOf = (tpl: Template, roleId: string): Statement[] =>
  Object.values(tpl.findResources("AWS::IAM::Policy"))
    .filter((p) => JSON.stringify((p.Properties as { Roles: unknown[] }).Roles).includes(`"${roleId}"`))
    .flatMap((p) => (p.Properties as { PolicyDocument: { Statement: Statement[] } }).PolicyDocument.Statement);
const trustOf = (tpl: Template, roleId: string): Statement[] =>
  ((tpl.toJSON().Resources[roleId].Properties as { AssumeRolePolicyDocument: { Statement: Statement[] } }).AssumeRolePolicyDocument.Statement);

test("developer deploy role keeps account trust and no web identity trust", () => {
  const id = roleLogicalId(t, "actionpotential-deployer");
  const trust = trustOf(t, id);
  assert.equal(trust.length, 1);
  assert.deepEqual([trust[0].Action].flat(), ["sts:AssumeRole"]);
  assert.ok(!JSON.stringify(trust).includes("Federated"));
});

test("stack creates the GitHub Actions OIDC provider for sts.amazonaws.com", () => {
  t.resourceCountIs("AWS::IAM::OIDCProvider", 1);
  t.hasResourceProperties("AWS::IAM::OIDCProvider", { Url: "https://token.actions.githubusercontent.com", ClientIdList: ["sts.amazonaws.com"] });
  t.resourceCountIs("Custom::AWSCDKOpenIdConnectProvider", 0);
});

test("GitHub deploy role trusts only this repository on refs/heads/main through the provider", () => {
  const id = roleLogicalId(t, "actionpotential-github-deployer");
  const trust = trustOf(t, id);
  assert.equal(trust.length, 1);
  const s = trust[0];
  assert.equal(s.Effect, "Allow");
  assert.deepEqual([s.Action].flat(), ["sts:AssumeRoleWithWebIdentity"]);
  assert.deepEqual(Object.keys(s.Principal ?? {}), ["Federated"]);
  const providerId = Object.keys(t.findResources("AWS::IAM::OIDCProvider"))[0];
  assert.deepEqual(s.Principal?.Federated, { "Fn::GetAtt": [providerId, "Arn"] });
  // Exact match only: no StringLike, no wildcards, both audience and subject pinned. The subject is this repository on main,
  // in the classic form or GitHub's immutable form (owner and repository ids), and nothing else.
  assert.deepEqual(s.Condition, {
    StringEquals: {
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      "token.actions.githubusercontent.com:sub": [
        "repo:swaasthsewa/ActionPotential:ref:refs/heads/main",
        "repo:swaasthsewa@252626859/ActionPotential@1478157522:ref:refs/heads/main",
      ],
    },
  });
  t.hasOutput("GitHubDeployRoleArn", { Value: { "Fn::GetAtt": [id, "Arn"] } });
});

test("GitHub deploy role may only push to the three repositories and run AWS-RunShellScript on the host", () => {
  const id = roleLogicalId(t, "actionpotential-github-deployer");
  const statements = statementsOf(t, id);
  assert.ok(statements.length > 0);
  const repoIds = Object.keys(t.findResources("AWS::ECR::Repository")).sort();
  const instanceId = Object.keys(t.findResources("AWS::EC2::Instance"))[0];
  const allowed = new Set([
    "ecr:GetAuthorizationToken",
    "ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage",
    "ecr:PutImage", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload",
    "ssm:SendCommand", "ssm:GetCommandInvocation",
  ]);
  const pushTargets = new Set<string>();
  for (const s of statements) {
    assert.equal(s.Effect, "Allow");
    const actions = [s.Action].flat();
    for (const a of actions) assert.ok(allowed.has(a), `unexpected action ${a}`);
    const resources = [s.Resource].flat();
    const wildcard = resources.includes("*");
    if (wildcard) {
      // Only the actions that have no resource-level permissions may use "*".
      for (const a of actions) assert.ok(a === "ecr:GetAuthorizationToken" || a === "ssm:GetCommandInvocation", `${a} on *`);
    }
    if (actions.some((a) => a.startsWith("ecr:") && a !== "ecr:GetAuthorizationToken")) {
      for (const r of resources) {
        const target = (r as { "Fn::GetAtt"?: [string, string] })["Fn::GetAtt"]?.[0];
        assert.ok(target && repoIds.includes(target), `ECR push on ${JSON.stringify(r)}`);
        pushTargets.add(target);
      }
    }
    if (actions.includes("ssm:SendCommand")) {
      assert.deepEqual(actions, ["ssm:SendCommand"]);
      const text = JSON.stringify(resources);
      assert.equal(resources.length, 2);
      assert.ok(text.includes(`{"Ref":"${instanceId}"}`) && text.includes(":instance/"), "SendCommand scoped to the host");
      assert.ok(text.includes("::document/AWS-RunShellScript"), "SendCommand scoped to the deploy document");
      assert.ok(!text.includes("document/*") && !text.includes("instance/*"));
    }
  }
  assert.deepEqual([...pushTargets].sort(), repoIds, "ECR push on exactly the three repositories");
  const all = statements.flatMap((s) => [s.Action].flat());
  for (const a of ["ecr:PutImage", "ecr:GetAuthorizationToken", "ssm:SendCommand", "ssm:GetCommandInvocation"]) assert.ok(all.includes(a), a);
  assert.ok(!all.some((a) => a.includes("*")), "no action wildcards");
});

test("an existing GitHub OIDC provider is imported by ARN instead of created", () => {
  const arn = "arn:aws:iam::111111111111:oidc-provider/token.actions.githubusercontent.com";
  const o = build({ githubOidcProviderArn: arn });
  o.resourceCountIs("AWS::IAM::OIDCProvider", 0);
  const trust = trustOf(o, roleLogicalId(o, "actionpotential-github-deployer"));
  assert.equal(trust[0].Principal?.Federated, arn);
  assert.deepEqual(trust[0].Condition?.StringEquals["token.actions.githubusercontent.com:sub"], [
    "repo:swaasthsewa/ActionPotential:ref:refs/heads/main",
    "repo:swaasthsewa@252626859/ActionPotential@1478157522:ref:refs/heads/main",
  ]);
  assert.throws(() => build({ githubOidcProviderArn: "arn:aws:iam::111111111111:oidc-provider/example.com" }), /githubOidcProviderArn/);
  assert.throws(() => build({ githubOidcProviderArn: "token.actions.githubusercontent.com" }), /githubOidcProviderArn/);
});

test("host role may invoke Bedrock models and nothing broader on Bedrock", () => {
  const statements = Object.values(t.findResources("AWS::IAM::Policy")).flatMap((p) => (p.Properties as { PolicyDocument: { Statement: { Action: string | string[] }[] } }).PolicyDocument.Statement);
  const bedrock = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith("bedrock:")));
  assert.ok(bedrock.length > 0);
  for (const s of bedrock) assert.deepEqual([s.Action].flat(), ["bedrock:InvokeModel"]);
});

// CR-02 W3-E10 (CR2-R37.2, D8): the host role may run Transcribe batch jobs (three actions, nothing else on Transcribe), and the
// Transcribe service may read only voice notes under raw/ and write only their transcripts there, for this account.
test("host role may start, poll and delete Transcribe jobs; Transcribe reads and writes only raw voice notes", () => {
  const statements = Object.values(t.findResources("AWS::IAM::Policy")).flatMap((p) => (p.Properties as { PolicyDocument: { Statement: { Action: string | string[] }[] } }).PolicyDocument.Statement);
  const transcribe = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith("transcribe:")));
  assert.equal(transcribe.length, 1);
  assert.deepEqual([transcribe[0]?.Action].flat().sort(), ["transcribe:DeleteTranscriptionJob", "transcribe:GetTranscriptionJob", "transcribe:StartTranscriptionJob"]);
  const bucketPolicy = Object.values(t.findResources("AWS::S3::BucketPolicy")).flatMap(
    (p) => (p.Properties as { PolicyDocument: { Statement: { Principal?: { Service?: string }; Action: string | string[]; Resource: unknown; Condition?: unknown }[] } }).PolicyDocument.Statement,
  );
  const service = bucketPolicy.filter((s) => s.Principal?.Service === "transcribe.amazonaws.com");
  assert.deepEqual(service.map((s) => [s.Action].flat()).sort(), [["s3:GetObject"], ["s3:PutObject"]]);
  const text = JSON.stringify(service.map((s) => s.Resource));
  assert.ok(text.includes("/raw/*/voice_note/*") && text.includes("/raw/*/voice_note/*.transcript.json"), text);
  for (const s of service) assert.ok(JSON.stringify(s.Condition).includes("aws:SourceAccount"), "confused-deputy guard");
});

const build = (extra: Partial<ConstructorParameters<typeof ActionPotentialStack>[2]>) =>
  Template.fromStack(
    new ActionPotentialStack(new cdk.App(), "Override", { env: { account: "111111111111", region: "ap-south-1" }, alertEmail: "owner@example.com", budgetLimitUsd: 40, domain: "app.example.com", ...extra }),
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

// CR-02 W3-L7 (CR2-R41.1, CR-O02): the Docker Compose download is checked before it is installed.
test("user data installs Docker Compose only after its SHA-256 matches the pinned value", () => {
  const instances = Object.values(t.findResources("AWS::EC2::Instance"));
  const userData = JSON.stringify(instances);
  assert.match(COMPOSE_SHA256, /^[0-9a-f]{64}$/);
  assert.ok(userData.includes(`curl -fsSL ${COMPOSE_URL} -o /tmp/docker-compose`), "downloads to a temporary file");
  const check = userData.indexOf(`echo '${COMPOSE_SHA256}  /tmp/docker-compose' | sha256sum -c -`);
  const install = userData.indexOf("install -m 755 /tmp/docker-compose /usr/local/lib/docker/cli-plugins/docker-compose");
  assert.ok(check > 0, "sha256sum -c of the pinned value");
  assert.ok(install > check, "installed after the check");
  assert.ok(userData.indexOf("set -euo pipefail") < check, "a failed check stops the script");
  assert.ok(!userData.includes("-o /usr/local/lib/docker/cli-plugins/docker-compose"), "never downloaded straight into place");
});

test("cdk.context.json is ignored in infra", () => {
  const ignore = readFileSync(join(__dirname, "..", ".gitignore"), "utf8").split("\n").map((l) => l.trim());
  assert.ok(ignore.includes("cdk.context.json"));
});

// CR-02 W3-L3 (CR2-R37.1): browsers PUT straight to the bucket, so CORS is strict and the host role reaches raw/ only.
test("bucket CORS allows only a PUT from the public site with the two signed headers", () => {
  const buckets = Object.values(t.findResources("AWS::S3::Bucket"));
  assert.equal(buckets.length, 1);
  const cors = (buckets[0]!.Properties as { CorsConfiguration: { CorsRules: unknown[] } }).CorsConfiguration.CorsRules;
  assert.deepEqual(cors, [{ AllowedMethods: ["PUT"], AllowedOrigins: ["https://app.example.com"], AllowedHeaders: ["content-type", "if-none-match"], ExposedHeaders: [], MaxAge: 300 }]);
  assert.ok(!JSON.stringify(cors).includes("*"), "no wildcard origin, method or header");
  const other = build({ domain: "demo.example.org" });
  const otherCors = (Object.values(other.findResources("AWS::S3::Bucket"))[0]!.Properties as { CorsConfiguration: { CorsRules: { AllowedOrigins: string[] }[] } }).CorsConfiguration.CorsRules;
  assert.deepEqual(otherCors[0]!.AllowedOrigins, ["https://demo.example.org"]);
});

test("the domain must be a plain host name", () => {
  for (const bad of ["", "https://app.example.com", "app.example.com/", "*.example.com", "App.Example.com", "localhost", "app.example.com:443", "a..b.com"]) {
    assert.throws(() => build({ domain: bad }), /must be a host name/, bad);
  }
});

test("host role reaches only raw/ objects of the bucket, and may list it", () => {
  const bucketId = Object.keys(t.findResources("AWS::S3::Bucket"))[0]!;
  const statements = Object.values(t.findResources("AWS::IAM::Policy")).flatMap((p) => (p.Properties as { PolicyDocument: { Statement: Statement[] } }).PolicyDocument.Statement);
  const s3 = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith("s3:")));
  assert.ok(s3.length > 0);
  const objectActions = s3.filter((s) => [s.Action].flat().some((a) => /^s3:(PutObject|DeleteObject|GetObject)/.test(a)));
  assert.ok(objectActions.length > 0);
  const actions = s3.flatMap((s) => [s.Action].flat());
  for (const a of ["s3:PutObject", "s3:DeleteObject*", "s3:GetObject*", "s3:List*"]) assert.ok(actions.includes(a), a);
  for (const st of s3) {
    for (const r of [st.Resource].flat()) {
      const text = JSON.stringify(r);
      assert.ok(text.includes(bucketId), `S3 statement on the upload bucket only: ${text}`);
      // An object resource ends in /raw/*; the only other one is the bucket itself (for List and GetBucket*).
      if (text.includes("/")) assert.ok(text.includes('"/raw/*"'), `object resource scoped to raw/: ${text}`);
    }
  }
});
