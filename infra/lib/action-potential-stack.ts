// AWS_Stack (task 12.1): one EC2 host (web, worker, scheduler, Caddy under Docker Compose), one RDS PostgreSQL, one private S3 bucket.
// The tests in infra/test and `cdk synth` (with the availability-zone lookup supplied in cdk.context.json) ran offline;
// the GitHub OIDC deploy role has not been deployed to a real account.
import * as cdk from "aws-cdk-lib";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as cw from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subs from "aws-cdk-lib/aws-sns-subscriptions";
import { Construct } from "constructs";

export const PARAMETER_PATH = "/actionpotential";
export const APP_NAMES = ["web", "worker", "scheduler"] as const;
export const HEALTH_NAMESPACE = "ActionPotential";
export const HEALTH_METRIC = "HealthCheckFailed";

export interface ActionPotentialStackProps extends cdk.StackProps {
  /** Receives budget and alarm emails. */
  alertEmail: string;
  /** Monthly budget in USD; the alert fires at 80 percent of actual spend and 100 percent of forecast. */
  budgetLimitUsd: number;
  /**
   * The public host name (the DOMAIN parameter, OWNER DECISION 8), for example `app.example.com`. The upload bucket's CORS
   * rule allows browser PUTs from `https://<domain>` only (CR2-R37.1).
   */
  domain: string;
  /** Optional IAM principal (for example your SSO administrator role) allowed to assume the deploy role. Defaults to this account. */
  deployerPrincipalArn?: string;
  /** RDS automated backup retention in days, integer 0 to 35. Default 7. Free plan accounts need 1. */
  dbBackupDays?: number;
  /** EC2 instance type. Must be ARM64 Graviton (t4g., m7g., c7g., ...) because the images and AMI are ARM64. Default t4g.medium. */
  instanceType?: string;
  /**
   * ARN of an existing GitHub Actions OIDC provider (`token.actions.githubusercontent.com`) in this account. An account holds
   * only one provider per URL, so pass this when one exists already; otherwise the stack creates it.
   */
  githubOidcProviderArn?: string;
}

export const DEFAULT_INSTANCE_TYPE = "t4g.medium";
// Docker Compose for the host (CR2-R41.1, CR-O02): pinned to one release, and the download is checked against the SHA-256 that
// the release publishes (docker-compose-linux-aarch64.sha256, checked 2026-12-03) before it is installed. To upgrade, change
// both values together.
export const COMPOSE_VERSION = "v2.29.7";
export const COMPOSE_SHA256 = "6e9fbd5daa20dca5d7d89145081ae8155d68ef2928b497d9f85b54fe0f9dbb2c";
export const COMPOSE_URL = `https://github.com/docker/compose/releases/download/${COMPOSE_VERSION}/docker-compose-linux-aarch64`;
export const DEFAULT_DB_BACKUP_DAYS = 7;
// GitHub Actions deploy (task 12.3): only workflow runs of this repository on the main branch may assume the role.
export const GITHUB_OIDC_HOST = "token.actions.githubusercontent.com";
export const GITHUB_REPOSITORY = "swaasthsewa/ActionPotential";
export const GITHUB_DEPLOY_REF = "refs/heads/main";
export const GITHUB_DEPLOY_SUBJECT = `repo:${GITHUB_REPOSITORY}:ref:${GITHUB_DEPLOY_REF}`;
// GitHub's immutable subject (repository setting `use_immutable_subject`, on for this repository and not switchable off): the
// owner and the repository are named with their numeric ids, so a renamed or re-created repository cannot reuse the trust.
// Read from GET /repos/swaasthsewa/ActionPotential/actions/oidc/customization/sub (sub_claim_prefix) on 2026-12-04.
export const GITHUB_IMMUTABLE_REPOSITORY = "swaasthsewa@252626859/ActionPotential@1478157522";
export const GITHUB_DEPLOY_SUBJECT_IMMUTABLE = `repo:${GITHUB_IMMUTABLE_REPOSITORY}:ref:${GITHUB_DEPLOY_REF}`;
/** Both forms, each an exact match: the token carries one of them, depending on the repository's subject setting. */
export const GITHUB_DEPLOY_SUBJECTS = [GITHUB_DEPLOY_SUBJECT, GITHUB_DEPLOY_SUBJECT_IMMUTABLE];
export const GITHUB_DEPLOY_ROLE_NAME = "actionpotential-github-deployer";
export const DEPLOY_DOCUMENT = "AWS-RunShellScript";
// A public DNS name: labels of letters, digits and hyphens, at least one dot, no scheme, port, path or wildcard.
const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function validateDomain(domain: string): void {
  if (!DOMAIN.test(domain)) throw new Error(`domain "${domain}" must be a host name such as app.example.com (lower case, no https:// and no path)`);
}

/** Browser uploads land under this prefix (src/platform/storage/raw-keys.ts); the lifecycle rule and the host role use it. */
export const RAW_PREFIX = "raw/";
/** Days after which anything under raw/ is deleted, whether or not the app deleted it (tech.md: raw uploads 7 days). */
export const RAW_EXPIRY_DAYS = 7;
/** Seconds a browser may cache the CORS preflight answer; matches the 300-second presigned URL. */
export const CORS_MAX_AGE_SECONDS = 300;

const GITHUB_OIDC_ARN = /^arn:aws[a-z-]*:iam::\d{12}:oidc-provider\/token\.actions\.githubusercontent\.com$/;

export function validateGithubOidcProviderArn(arn: string): void {
  if (!GITHUB_OIDC_ARN.test(arn)) {
    throw new Error(`githubOidcProviderArn "${arn}" must look like arn:aws:iam::<12-digit account>:oidc-provider/${GITHUB_OIDC_HOST}`);
  }
}
// Graviton families: a letter or two, a digit, then "g" (optionally "gd", "gn"), for example t4g, m7g, c7gd, r8g.
const GRAVITON_TYPE = /^[a-z]+\d+g[a-z]*\.(nano|micro|small|medium|large|x?large|\d+xlarge|metal)$/;

export function validateInfraOptions(instanceType: string, dbBackupDays: number): void {
  if (!GRAVITON_TYPE.test(instanceType)) {
    throw new Error(`instanceType "${instanceType}" is not an ARM64 Graviton type (for example t4g.small, t4g.medium, m7g.large); the images and AMI are ARM64`);
  }
  if (!Number.isInteger(dbBackupDays) || dbBackupDays < 0 || dbBackupDays > 35) {
    throw new Error(`dbBackupDays "${dbBackupDays}" must be an integer from 0 to 35`);
  }
}

export class ActionPotentialStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: ActionPotentialStackProps) {
    super(scope, id, props);
    const instanceType = props.instanceType ?? DEFAULT_INSTANCE_TYPE;
    const dbBackupDays = props.dbBackupDays ?? DEFAULT_DB_BACKUP_DAYS;
    validateInfraOptions(instanceType, dbBackupDays);
    validateDomain(props.domain);
    if (props.githubOidcProviderArn !== undefined) validateGithubOidcProviderArn(props.githubOidcProviderArn);
    const region = this.region;

    // Public subnets for the host, isolated subnets (no route to the internet, no NAT gateway) for the database.
    const vpc = new ec2.Vpc(this, "Vpc", {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: "isolated", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });

    const alerts = new sns.Topic(this, "Alerts");
    alerts.addSubscription(new subs.EmailSubscription(props.alertEmail));

    // Storage: private, SSE-S3, TLS only (CR2-R37.1). Browsers PUT uploads straight here with a presigned URL, under
    // `raw/<workspaceId>/<purpose>/<id>`; the app deletes each object after processing and the raw/ rule deletes anything left
    // after 7 days. CORS allows only a PUT from the public site with the two headers the presigned URL signs.
    const bucket = new s3.Bucket(this, "Uploads", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: false,
      lifecycleRules: [
        { id: "expire-raw-uploads", enabled: true, prefix: RAW_PREFIX, expiration: cdk.Duration.days(RAW_EXPIRY_DAYS) },
        { id: "abort-incomplete-multipart", enabled: true, abortIncompleteMultipartUploadAfter: cdk.Duration.days(1) },
      ],
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.PUT],
          allowedOrigins: [`https://${props.domain}`],
          allowedHeaders: ["content-type", "if-none-match"],
          exposedHeaders: [],
          maxAge: CORS_MAX_AGE_SECONDS,
        },
      ],
    });

    const repos = Object.fromEntries(
      APP_NAMES.map((n) => [
        n,
        new ecr.Repository(this, `Repo-${n}`, {
          repositoryName: `actionpotential/${n}`,
          imageScanOnPush: true,
          removalPolicy: cdk.RemovalPolicy.RETAIN,
          lifecycleRules: [{ maxImageCount: 10 }],
        }),
      ]),
    ) as Record<(typeof APP_NAMES)[number], ecr.Repository>;

    const logGroup = new logs.LogGroup(this, "Logs", {
      logGroupName: "/actionpotential/app",
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // Host security group: web ports only. No SSH; access is Session Manager.
    const hostSg = new ec2.SecurityGroup(this, "HostSg", { vpc, description: "Action Potential host: 80 and 443 only", allowAllOutbound: true });
    hostSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), "HTTP (redirects to HTTPS)");
    hostSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), "HTTPS");

    const role = new iam.Role(this, "HostRole", {
      assumedBy: new iam.ServicePrincipal("ec2.amazonaws.com"),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName("AmazonSSMManagedInstanceCore")],
    });
    // Reads only /actionpotential/*.
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath"],
        resources: [`arn:${this.partition}:ssm:${region}:${this.account}:parameter${PARAMETER_PATH}/*`, `arn:${this.partition}:ssm:${region}:${this.account}:parameter${PARAMETER_PATH}`],
      }),
    );
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["kms:Decrypt"],
        resources: [`arn:${this.partition}:kms:${region}:${this.account}:key/*`],
        conditions: { StringEquals: { "kms:ViaService": `ssm.${region}.amazonaws.com` } },
      }),
    );
    // Live AI (AI_MODE=live) calls the Bedrock Converse API with the host role.
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["bedrock:InvokeModel"],
        resources: [`arn:${this.partition}:bedrock:*::foundation-model/*`, `arn:${this.partition}:bedrock:*:${this.account}:inference-profile/*`],
      }),
    );
    // Objects under raw/ only (read, write, delete); the bucket-level read lets a missing object read as 404, not 403.
    bucket.grantReadWrite(role, `${RAW_PREFIX}*`);
    // Live voice notes (CR2-R37.2, D8; src/platform/ai-live/transcribe.ts): Amazon Transcribe batch jobs, started, polled and
    // deleted by the Worker. Transcribe reads the recording and writes its transcript with this role's raw/* grant above (no
    // DataAccessRoleArn); the bucket statement below covers the service reading and writing those objects itself. Unused until
    // TRANSCRIBE_ENABLED is true. The transcription-job actions are not scoped by resource here: "*" as in AWS's own examples.
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["transcribe:StartTranscriptionJob", "transcribe:GetTranscriptionJob", "transcribe:DeleteTranscriptionJob"],
        resources: ["*"],
      }),
    );
    bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [new iam.ServicePrincipal("transcribe.amazonaws.com")],
        actions: ["s3:GetObject"],
        resources: [bucket.arnForObjects(`${RAW_PREFIX}*/voice_note/*`)],
        conditions: { StringEquals: { "aws:SourceAccount": this.account } },
      }),
    );
    bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [new iam.ServicePrincipal("transcribe.amazonaws.com")],
        actions: ["s3:PutObject"],
        resources: [bucket.arnForObjects(`${RAW_PREFIX}*/voice_note/*.transcript.json`)],
        conditions: { StringEquals: { "aws:SourceAccount": this.account } },
      }),
    );
    logGroup.grantWrite(role);
    for (const r of Object.values(repos)) r.grantPull(role);
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["cloudwatch:PutMetricData"],
        resources: ["*"],
        conditions: { StringEquals: { "cloudwatch:namespace": HEALTH_NAMESPACE } },
      }),
    );

    const userData = ec2.UserData.forLinux();
    userData.addCommands(
      "set -euo pipefail",
      "dnf install -y docker jq cronie",
      "systemctl enable --now docker crond",
      "mkdir -p /usr/local/lib/docker/cli-plugins",
      // Downloaded to a temporary file and installed only when the checksum matches; with set -e a mismatch stops the script.
      `curl -fsSL ${COMPOSE_URL} -o /tmp/docker-compose`,
      `echo '${COMPOSE_SHA256}  /tmp/docker-compose' | sha256sum -c -`,
      "install -m 755 /tmp/docker-compose /usr/local/lib/docker/cli-plugins/docker-compose",
      "rm -f /tmp/docker-compose",
      "mkdir -p /opt/actionpotential",
      // 2 GiB swap file for small hosts (t4g.small has 2 GiB RAM). Runs once: skipped if the file exists.
      "if [ ! -f /swapfile ]; then fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi",
      // Publishes 1 when /api/health does not answer 200, else 0. The health alarm reads this metric.
      `cat > /usr/local/bin/ap-health-metric.sh <<'SCRIPT'
#!/bin/bash
code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' http://127.0.0.1:3000/api/health -H 'X-Forwarded-For: 127.0.0.1' || true)
value=1; [ "$code" = "200" ] && value=0
TOKEN=$(curl -s -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')
REGION=$(curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/placement/region)
aws cloudwatch put-metric-data --region "$REGION" --namespace ${HEALTH_NAMESPACE} --metric-name ${HEALTH_METRIC} --value $value
SCRIPT`,
      "chmod +x /usr/local/bin/ap-health-metric.sh",
      `echo '* * * * * root /usr/local/bin/ap-health-metric.sh >/dev/null 2>&1' > /etc/cron.d/ap-health`,
    );

    const instance = new ec2.Instance(this, "Host", {
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      instanceType: new ec2.InstanceType(instanceType),
      machineImage: ec2.MachineImage.latestAmazonLinux2023({ cpuType: ec2.AmazonLinuxCpuType.ARM_64 }),
      securityGroup: hostSg,
      role,
      userData,
      httpTokens: ec2.HttpTokens.REQUIRED, // IMDSv2 required
      // Containers sit one network hop behind the host; hop limit 1 would block their IMDSv2 calls.
      httpPutResponseHopLimit: 2,
      blockDevices: [{ deviceName: "/dev/xvda", volume: ec2.BlockDeviceVolume.ebs(30, { volumeType: ec2.EbsDeviceVolumeType.GP3, encrypted: true }) }],
    });
    const eip = new ec2.CfnEIP(this, "HostIp", { instanceId: instance.instanceId, domain: "vpc" });

    // Database: reachable only from the host security group, TLS required, backups (default 7 days, see dbBackupDays), one zone.
    const dbSg = new ec2.SecurityGroup(this, "DbSg", { vpc, description: "PostgreSQL from the host only", allowAllOutbound: false });
    dbSg.addIngressRule(hostSg, ec2.Port.tcp(5432), "PostgreSQL from the host");
    const engine = rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16 });
    const db = new rds.DatabaseInstance(this, "Db", {
      engine,
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [dbSg],
      multiAz: false,
      allocatedStorage: 20,
      maxAllocatedStorage: 50,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      publiclyAccessible: false,
      databaseName: "actionpotential",
      credentials: rds.Credentials.fromGeneratedSecret("ap_admin"),
      parameterGroup: new rds.ParameterGroup(this, "DbParams", { engine, parameters: { "rds.force_ssl": "1" } }),
      backupRetention: cdk.Duration.days(dbBackupDays),
      deletionProtection: false,
      removalPolicy: cdk.RemovalPolicy.SNAPSHOT,
    });

    // Alarms. All notify the alert topic; a failed system check also asks EC2 to recover the instance.
    const dimensions = { InstanceId: instance.instanceId };
    const systemCheck = new cw.Alarm(this, "SystemStatusAlarm", {
      alarmDescription: "EC2 system status check failed; auto-recover",
      metric: new cw.Metric({ namespace: "AWS/EC2", metricName: "StatusCheckFailed_System", dimensionsMap: dimensions, statistic: "Maximum", period: cdk.Duration.minutes(1) }),
      threshold: 1,
      comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 2,
      treatMissingData: cw.TreatMissingData.NOT_BREACHING,
    });
    systemCheck.addAlarmAction(new cwActions.Ec2Action(cwActions.Ec2InstanceAction.RECOVER), new cwActions.SnsAction(alerts));
    const instanceCheck = new cw.Alarm(this, "InstanceStatusAlarm", {
      alarmDescription: "EC2 instance status check failed",
      metric: new cw.Metric({ namespace: "AWS/EC2", metricName: "StatusCheckFailed_Instance", dimensionsMap: dimensions, statistic: "Maximum", period: cdk.Duration.minutes(1) }),
      threshold: 1,
      comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 3,
      treatMissingData: cw.TreatMissingData.NOT_BREACHING,
    });
    instanceCheck.addAlarmAction(new cwActions.SnsAction(alerts));
    const healthAlarm = new cw.Alarm(this, "HealthCheckAlarm", {
      alarmDescription: "/api/health failed three times in a row, or the host stopped reporting",
      metric: new cw.Metric({ namespace: HEALTH_NAMESPACE, metricName: HEALTH_METRIC, statistic: "Maximum", period: cdk.Duration.minutes(1) }),
      threshold: 1,
      comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 3,
      treatMissingData: cw.TreatMissingData.BREACHING,
    });
    healthAlarm.addAlarmAction(new cwActions.SnsAction(alerts));
    const storageAlarm = new cw.Alarm(this, "DbFreeStorageAlarm", {
      alarmDescription: "RDS free storage below 3 GiB",
      metric: db.metricFreeStorageSpace({ period: cdk.Duration.minutes(5), statistic: "Minimum" }),
      threshold: 3 * 1024 * 1024 * 1024,
      comparisonOperator: cw.ComparisonOperator.LESS_THAN_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cw.TreatMissingData.NOT_BREACHING,
    });
    storageAlarm.addAlarmAction(new cwActions.SnsAction(alerts));

    new budgets.CfnBudget(this, "MonthlyBudget", {
      budget: { budgetName: "actionpotential-monthly", budgetType: "COST", timeUnit: "MONTHLY", budgetLimit: { amount: props.budgetLimitUsd, unit: "USD" } },
      notificationsWithSubscribers: [
        { notification: { notificationType: "ACTUAL", comparisonOperator: "GREATER_THAN", threshold: 80, thresholdType: "PERCENTAGE" }, subscribers: [{ subscriptionType: "EMAIL", address: props.alertEmail }] },
        { notification: { notificationType: "FORECASTED", comparisonOperator: "GREATER_THAN", threshold: 100, thresholdType: "PERCENTAGE" }, subscribers: [{ subscriptionType: "EMAIL", address: props.alertEmail }] },
      ],
    });

    // Deploy role (decision "Deploy path to AWS", option A): assumed from a developer machine to push images and run the deploy
    // script on the host through SSM. No long-lived keys. The GitHub Actions role below is separate.
    const deployRole = new iam.Role(this, "DeployRole", {
      roleName: "actionpotential-deployer",
      assumedBy: props.deployerPrincipalArn ? new iam.ArnPrincipal(props.deployerPrincipalArn) : new iam.AccountPrincipal(this.account),
      maxSessionDuration: cdk.Duration.hours(2),
    });
    deployRole.addToPolicy(new iam.PolicyStatement({ actions: ["ecr:GetAuthorizationToken"], resources: ["*"] }));
    for (const r of Object.values(repos)) r.grantPullPush(deployRole);
    deployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:SendCommand"],
        resources: [`arn:${this.partition}:ec2:${region}:${this.account}:instance/${instance.instanceId}`, `arn:${this.partition}:ssm:${region}::document/AWS-RunShellScript`],
      }),
    );
    deployRole.addToPolicy(new iam.PolicyStatement({ actions: ["ssm:GetCommandInvocation", "ssm:ListCommandInvocations"], resources: ["*"] }));

    // GitHub Actions deploy role (.github/workflows/deploy.yml). Trust: GitHub OIDC tokens for sts.amazonaws.com whose subject is
    // exactly this repository on refs/heads/main. A job with `environment:` gets a different subject and is refused. Permissions
    // cover only what scripts/deploy/push-and-deploy.sh calls: ECR login and push to the three repositories, SendCommand with
    // AWS-RunShellScript to this instance, and GetCommandInvocation (no resource-level scoping exists for it).
    // `sts get-caller-identity` needs no permission.
    const githubOidcProviderArn =
      props.githubOidcProviderArn ??
      new iam.CfnOIDCProvider(this, "GitHubOidcProvider", {
        url: `https://${GITHUB_OIDC_HOST}`,
        clientIdList: ["sts.amazonaws.com"],
        // IAM verifies GitHub tokens through its trusted CA library and ignores these; listed for older API behaviour.
        thumbprintList: ["6938fd4d98bab03faadb97b34396831e3780aea1", "1c58a3a8518e8759bf075b76b750d4f2df264fcd"],
      }).attrArn;
    const githubDeployRole = new iam.Role(this, "GitHubDeployRole", {
      roleName: GITHUB_DEPLOY_ROLE_NAME,
      description: `GitHub Actions deploy for ${GITHUB_REPOSITORY} on ${GITHUB_DEPLOY_REF} only`,
      assumedBy: new iam.FederatedPrincipal(
        githubOidcProviderArn,
        {
          StringEquals: {
            [`${GITHUB_OIDC_HOST}:aud`]: "sts.amazonaws.com",
            [`${GITHUB_OIDC_HOST}:sub`]: GITHUB_DEPLOY_SUBJECTS,
          },
        },
        "sts:AssumeRoleWithWebIdentity",
      ),
      maxSessionDuration: cdk.Duration.hours(1),
    });
    githubDeployRole.addToPolicy(new iam.PolicyStatement({ actions: ["ecr:GetAuthorizationToken"], resources: ["*"] }));
    for (const r of Object.values(repos)) r.grantPullPush(githubDeployRole);
    githubDeployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:SendCommand"],
        resources: [`arn:${this.partition}:ec2:${region}:${this.account}:instance/${instance.instanceId}`, `arn:${this.partition}:ssm:${region}::document/${DEPLOY_DOCUMENT}`],
      }),
    );
    githubDeployRole.addToPolicy(new iam.PolicyStatement({ actions: ["ssm:GetCommandInvocation"], resources: ["*"] }));

    new cdk.CfnOutput(this, "ElasticIp", { value: eip.ref, description: "Point the DNS A record here" });
    new cdk.CfnOutput(this, "InstanceId", { value: instance.instanceId });
    new cdk.CfnOutput(this, "BucketName", { value: bucket.bucketName, description: "Value for the S3_BUCKET parameter" });
    new cdk.CfnOutput(this, "DbEndpoint", { value: db.dbInstanceEndpointAddress });
    new cdk.CfnOutput(this, "DbSecretArn", { value: db.secret?.secretArn ?? "", description: "Secrets Manager secret with the database admin password" });
    new cdk.CfnOutput(this, "DeployRoleArn", { value: deployRole.roleArn });
    new cdk.CfnOutput(this, "GitHubDeployRoleArn", { value: githubDeployRole.roleArn, description: "Value for the repository variable AWS_DEPLOY_ROLE_ARN" });
    new cdk.CfnOutput(this, "EcrRegistry", { value: `${this.account}.dkr.ecr.${region}.amazonaws.com` });
  }
}
