# AWS setup guide

This guide takes you from no AWS account to a running Action Potential site. It assumes you have not used AWS before. Nothing here has been run against a real account: the code was written without AWS, Docker or the npm registry, so expect to fix small things on the first attempt and tell the developer what failed.

How it works (decision "Deploy path to AWS" in `docs/decisions.md`, option A): you build the Docker images on your own computer, push them to AWS (ECR), and tell the server to pull and start them. The same deploy can also run from GitHub Actions through OIDC, started by hand from the Actions tab (section 9a). It spends Actions minutes only when you run it.

What gets created: one server (EC2) running the web app, the worker, the scheduler and the Caddy web server (which gets the HTTPS certificate); one PostgreSQL database (RDS); one private storage bucket (S3); three image repositories (ECR); alarms, logs and a budget alert.

## 0. Status of the code (read once)

The Worker reads AWS credentials from the EC2 instance role through IMDSv2 (`AP_CREDENTIALS_SOURCE=ec2` in `docker-compose.yml`), and the stack sets the metadata hop limit to 2 so containers can reach it. The Worker now builds the AI Gateway (`src/live-gateway.ts`): with `AI_MODE=simulator` in production it refuses to process imports (so fake output never becomes real facts); set `AI_MODE=live` and `SANDBOX_MODE=false` once Bedrock model access is granted. The first deploy ran on 2026-12-01 with `AI_MODE=simulator`: migrations 0001 to 0016 applied on RDS and `/api/health` answered 200 over HTTPS. Bedrock (`AI_MODE=live`) and the GitHub Actions deploy (section 9a) have not run against real AWS yet. If something fails, use the log group `/actionpotential/app` and Session Manager to look.

## 1. What you need to give me (checklist)

| # | Value | Where it is used | Example |
|---|---|---|---|
| 1 | AWS account ID (12 digits) | `-c account=...` for CDK | `123456789012` |
| 2 | AWS Region | fixed to `ap-south-1` (Mumbai) | |
| 3 | Public domain name (OWNER DECISION 8) | parameter `DOMAIN` and `APP_BASE_URL`, DNS record | `app.yourdomain.in` |
| 4 | Email for budget and alarm messages | `-c budgetEmail=...` | you@yourdomain.in |
| 5 | Monthly budget limit in USD | `-c budgetLimitUsd=...` | `60` |
| 5a | Public host name, the same value as the `DOMAIN` parameter: the upload bucket's CORS rule allows browser uploads from `https://<domain>` only (CR2-R37.1) | `-c domain=...` | `app.example.com` |
| 6 | Optional: ARN of the role or user allowed to run deploys | `-c deployerPrincipalArn=...` | leave empty to allow this account |
| 7 | Three random secrets you generate yourself | SSM parameters | see section 6 |
| 8 | Database passwords | SSM parameters | see section 7 |

Secrets (rows 7 and 8) never go in chat, email, Git or this repository. You type them into AWS yourself.

## 2. Create the AWS account and an administrator sign-in

Do not enable IAM Identity Center. Enabling it creates an AWS Organization, which can make free credits inactive. Use a plain IAM user instead (decision "AWS sign-in for the owner (no Identity Center)" in `docs/decisions.md`).

1. Go to aws.amazon.com and choose Create an AWS account. You need an email address, a card and a phone number. This is the "root user".
2. Sign in as the root user, open Account (top right) and turn on multi-factor authentication (MFA) with an authenticator app. Then stop using the root user for daily work. Do not create access keys for the root user.
3. In the console open **IAM**, Users, Create user. Name it `ap-admin`. Console access is not needed. If you want it, turn it on and also add MFA for this user.
4. On the permissions step choose Attach policies directly and select the managed policy **AdministratorAccess**. CDK bootstrap and deploy create roles, buckets, a database and more, so they need broad rights.
5. Open the user, Security credentials, Create access key, use case **Command Line Interface (CLI)**. Copy the access key ID and secret access key into your password manager. The secret is shown once. Never commit it, paste it in chat or share it.
6. Note your 12-digit account ID (top right menu in the console): this is value 1. Pass it on the command line as `<ACCOUNT_ID>`. Do not write it into files in this repository.

Safety rules for this key:

- Keep it only on the owner's own PC.
- Rotate it or set it to Inactive in IAM (Security credentials) after setup is done. Create a new one when you next deploy.
- Once the stack exists, consider replacing AdministratorAccess with a narrower policy, and use the stack's `actionpotential-deployer` role for routine deploys.
- The budget alert from the stack (section 5) limits the damage from runaway spend.

## 3. Install the tools on your computer

You need: Node 22, Docker Desktop (with buildx), the AWS CLI v2, `jq` and Git.

1. Node 22: nodejs.org, or `nvm install 22`. Check: `node --version`.
2. AWS CLI v2: docs.aws.amazon.com/cli, "Install or update". Check: `aws --version`.
3. Docker Desktop: docker.com. Check: `docker buildx version`.
4. jq: `brew install jq` (Mac) or `sudo apt install jq` (Linux).
5. Sign the CLI in with the access key from section 2: run `aws configure --profile ap` and enter the access key ID, the secret, region `ap-south-1` and output format `json`. Then select the profile: `export AWS_PROFILE=ap` (PowerShell: `$env:AWS_PROFILE="ap"`). Check: `aws sts get-caller-identity` shows your account ID and the user `ap-admin`.

On Windows, run the bash deploy scripts (`scripts/deploy/*.sh`) from Git Bash or WSL.
6. CDK (the tool that creates the AWS resources) comes with the infra package, nothing global needed:

```
cd infra
npm install
```

## 4. Bootstrap CDK (once per account and region)

```
cd infra
npx cdk bootstrap aws://<ACCOUNT_ID>/ap-south-1
```

Bootstrap does not need the stack values, so the app skips the stack when `budgetEmail` and `budgetLimitUsd` are absent. If bootstrap still complains about missing context, pass the same values as in section 5:

```
npx cdk bootstrap aws://<ACCOUNT_ID>/ap-south-1 -c account=<ACCOUNT_ID> -c budgetEmail=<EMAIL> -c budgetLimitUsd=60 -c domain=<DOMAIN>
```

PowerShell: run these on one line, and set the profile first with `$env:AWS_PROFILE = "<profile>"` (or add `--profile <profile>`). If an argument is mangled, quote it, for example `-c "budgetEmail=you@example.com"`.

This creates a small staging bucket and roles that CDK uses. It costs almost nothing.

## 5. Create the stack

```
cd infra
npm test          # CDK assertion tests (unverified until you run them)
npx cdk synth -c account=<ACCOUNT_ID> -c budgetEmail=<EMAIL> -c budgetLimitUsd=60 -c domain=<DOMAIN>
npx cdk deploy -c account=<ACCOUNT_ID> -c budgetEmail=<EMAIL> -c budgetLimitUsd=60 -c domain=<DOMAIN>
```

Add `-c deployerPrincipalArn=<ARN>` if you want to limit who may assume the deploy role. Optional `-c dbBackupDays=<0-35>` (default 7) and `-c instanceType=<ARM64 type>` (default `t4g.medium`; must be Graviton such as `t4g.`, `m7g.`, `c7g.`) change the sizes.

**Free plan accounts.** An AWS account on the Free plan (new-account credits) rejects 7-day RDS backups and allows only free-tier-eligible EC2 types. Deploy with:

```
npx cdk deploy -c account=<ACCOUNT_ID> -c budgetEmail=<EMAIL> -c budgetLimitUsd=60 -c domain=<DOMAIN> -c dbBackupDays=1 -c instanceType=t4g.small
```

`t4g.small` has 2 GiB RAM for web, worker, scheduler and Caddy, so the host creates a 2 GiB swap file on first boot. See the decision "Hosting on the AWS Free plan" in `docs/decisions.md`.

If a first deploy failed, clean up before retrying. The stack keeps the three ECR repositories and the uploads bucket (Retain policy), which blocks a new deploy with "already exists":

```
aws ecr delete-repository --repository-name actionpotential/web --force --region ap-south-1
aws ecr delete-repository --repository-name actionpotential/worker --force --region ap-south-1
aws ecr delete-repository --repository-name actionpotential/scheduler --force --region ap-south-1
aws s3 ls                                  # find the bucket named actionpotential-uploads-...
aws s3 rb s3://<name> --force
aws cloudformation delete-stack --stack-name ActionPotential --region ap-south-1
aws cloudformation wait stack-delete-complete --stack-name ActionPotential --region ap-south-1
```

Wait for the stack deletion to finish, then deploy again. Confirm the IAM changes when asked. It takes 10 to 20 minutes (the database is the slow part).

Afterwards:

1. Open your email and **confirm the two subscriptions** (alarms topic and budget). Alarms stay silent until you confirm.
2. Note the stack outputs: `ElasticIp`, `InstanceId`, `BucketName`, `DbEndpoint`, `DbSecretArn`, `DeployRoleArn`, `GitHubDeployRoleArn`, `EcrRegistry`.

What the stack contains and why:

- VPC with public subnets (server) and isolated subnets (database); no NAT gateway, which saves about 35 USD a month.
- EC2 `t4g.medium` by default, `t4g.small` on the Free plan (Amazon Linux 2023, ARM64), Elastic IP, security group open only on 80 and 443, no SSH (you get a shell through Session Manager), IMDSv2 required, auto-recover alarm on system status.
- RDS PostgreSQL 16 `db.t4g.micro`, one zone, private, encrypted, 7-day backups by default (1 day on the Free plan), TLS required (`rds.force_ssl=1`), reachable only from the server's security group. The admin password is generated and stored in Secrets Manager.
- S3 bucket: private, encrypted (SSE-S3), HTTPS only. Browsers upload imports, card photos and voice notes straight to it with a presigned PUT (300 seconds, exact size and type, no overwrite) under `raw/`; the app deletes each object after processing and a lifecycle rule deletes anything under `raw/` after 7 days. CORS allows only a PUT from `https://<domain>`. The host role may read, write and delete under `raw/` only.
- ECR repositories `actionpotential/web`, `worker`, `scheduler`.
- Log group `/actionpotential/app` (30 days).
- Alarms: instance status, system status (with auto-recover), `/api/health` failing (the server publishes a metric each minute), RDS free storage under 3 GiB.
- Budget alert at 80 percent of actual and 100 percent of forecast spend.
- IAM role `actionpotential-deployer` for pushing images and running the deploy through SSM. The server's own role can read only `/actionpotential/*` in Parameter Store.
- The GitHub Actions OIDC provider (`token.actions.githubusercontent.com`) and IAM role `actionpotential-github-deployer` for the deploy workflow (section 9a).

## 6. Set the parameters

The server reads its settings from Parameter Store under `/actionpotential/` every time it deploys. The list lives in `infra/parameters.json` (one entry per setting the app reads, plus `DOMAIN` for Caddy). Secrets must be type `SecureString`. CDK cannot create them, so you do.

Generate three secrets (each is 64 random characters; keep a copy in a password manager, especially `CONSENT_MASTER_KEY`, because losing it makes stored consent records unreadable):

```
openssl rand -base64 48    # run three times: AUTH_SECRET, CONSENT_MASTER_KEY, MCP_KEY_PEPPER
```

Set one parameter (repeat for each row below):

```
aws ssm put-parameter --region ap-south-1 --name /actionpotential/AUTH_SECRET --type SecureString --value '<value>' --overwrite
aws ssm put-parameter --region ap-south-1 --name /actionpotential/APP_BASE_URL --type String --value 'https://app.yourdomain.in' --overwrite
```

| Parameter | Type | Value |
|---|---|---|
| `NODE_ENV` | String | `production` |
| `APP_BASE_URL` | String | `https://<your domain>` |
| `DOMAIN` | String | `<your domain>` (no https) |
| `SANDBOX_MODE` | String | `true` (keep until the owner decides, `docs/decisions.md` issue 10) |
| `S3_BUCKET` | String | stack output `BucketName` |
| `AI_MODE` | String | `simulator` (`live` uses Bedrock through the host role, see the next section) |
| `AI_DAILY_TOKEN_BUDGET` | String, optional | `100000` |
| `AI_COST_PER_1K_INPUT_INR` | String, optional | rupees per 1,000 input tokens of the live model, for example `0.25`; used for the cost estimate in the AI usage logs and on Admin, AI usage. Missing reads as 0 |
| `AI_COST_PER_1K_OUTPUT_INR` | String, optional | rupees per 1,000 output tokens of the live model. Missing reads as 0 |
| `DEMO_ENABLED` | String | `true` on the public demo stack (see below); `false` on any other stack |
| `DEMO_SIGNIN_PER_MINUTE` | String, optional | `30`: demo sign-ins per client address per minute, so a judging team on one network is not blocked. Missing reads as 30 |
| `SIGNUP_OPEN` | String, optional | `false` (sign-up by invitation); `true` opens `/signup` |
| `PUBLIC_CONTACT_EMAIL` | String, optional | the sales and pricing contact shown on `/pricing`, for example `sales@<your domain>` |
| `AUTH_SECRET` | SecureString | random, 32+ characters |
| `CONSENT_MASTER_KEY` | SecureString | random, 32+ characters |
| `MCP_KEY_PEPPER` | SecureString | random |
| `DATABASE_URL` | SecureString | see section 7 |
| `DATABASE_MIGRATION_URL` | SecureString | see section 7 |
| `AUTH_DATABASE_URL` | SecureString | see section 7 |
| `AI_TEXT_API_KEY`, `AI_VISION_API_KEY`, `AI_SPEECH_API_KEY` | not needed | the Bedrock adapter signs with the host role, so no key is read |
| `OPS_DATABASE_URL` | SecureString, optional | the operator console's connection string, see [The operator console](#the-operator-console-ops) |
| `OPS_ALLOWED_EMAILS` | String, optional | comma-separated operator emails, for example `you@<your domain>` |
| `OPS_ALLOWED_CIDRS` | String, optional | comma-separated addresses or ranges allowed to open `/ops`, for example your office address `203.0.113.7` |
| `OPS_TOTP_KEY` | SecureString, optional | `openssl rand -base64 32` (exactly 32 bytes); back it up |

`AWS_REGION` is added automatically by the deploy script. `APP_COMMIT` is set by `docker-compose.yml` from the image tag, so it needs no parameter. Do not create empty parameters: Parameter Store rejects empty values, and the app treats a missing one as unset.

**The public demo stack runs with the demo on.** Set `DEMO_ENABLED` to `true`, as `infra/parameters.json` does, so `/demo` on the public URL signs a visitor in to a private Demo_Copy of the sample business (see [The demo](demo.md)). Each copy holds sample data only, runs in Sandbox_Mode and is deleted after 24 hours; the demo sign-in has its own per-address limit, and the upload limits in the Caddyfile and the routes apply to demo copies too. A missing parameter counts as `false`, so the demo stays off on a stack where you leave it out. After you change it, restart the Web container (deploy again) for the new value to apply.

```
aws ssm put-parameter --region ap-south-1 --name /actionpotential/DEMO_ENABLED --type String --value 'true' --overwrite
```

### The operator console (`/ops`)

The console is off until `OPS_DATABASE_URL`, `OPS_ALLOWED_EMAILS` and `OPS_TOTP_KEY` are all set; until then every `/ops` address answers "not found". No page links to it, and it sends `noindex`.

1. After the deploy that applies migrations 0034 and 0035, add a login user for the `ap_ops` role in psql (section 7 shows how to open psql on the server). `ap_ops` has no `BYPASSRLS` and no grant on any workspace table; it reads across workspaces only through the `ops_` functions, which return counts and workspace-level fields.
   ```
   CREATE ROLE ap_ops_login LOGIN PASSWORD '<password 3>' IN ROLE ap_ops;
   ```
2. Put the four parameters:
   ```
   aws ssm put-parameter --region ap-south-1 --name /actionpotential/OPS_DATABASE_URL --type SecureString --value 'postgres://ap_ops_login:<password 3>@<DbEndpoint>:5432/actionpotential?sslmode=verify-full' --overwrite
   aws ssm put-parameter --region ap-south-1 --name /actionpotential/OPS_ALLOWED_EMAILS --type String --value 'you@<your domain>' --overwrite
   aws ssm put-parameter --region ap-south-1 --name /actionpotential/OPS_ALLOWED_CIDRS --type String --value '<your address>' --overwrite
   aws ssm put-parameter --region ap-south-1 --name /actionpotential/OPS_TOTP_KEY --type SecureString --value "$(openssl rand -base64 32)" --overwrite
   ```
   `OPS_ALLOWED_CIDRS` is optional; leave it out to allow any address to try to sign in. Keep a copy of `OPS_TOTP_KEY` somewhere safe: without it, every operator has to set up TOTP again.
3. Deploy again, so the containers read the new values.
4. Add yourself as an operator on the server. The password is read from the terminal and is never part of the command, so it does not land in the shell history:
   ```
   cd /opt/actionpotential && sudo docker compose exec web npm run ops:add-operator -- you@<your domain>
   ```
   The script prints the TOTP set-up link and the secret once. Add it to an authenticator app, then sign in at `https://<your domain>/ops/signin` with the email, the password and the 6-digit code. `--reset-password` and `--reset-totp` change an existing operator and close their open sessions.

A session ends after 30 minutes without a request, and always after 8 hours. Sign-in is limited to 10 tries in 15 minutes per address and 5 per email. Every operator action writes one row to the Operator audit tab.

### Bedrock and the AI keys

A live Bedrock adapter exists (`src/platform/ai-live/bedrock.ts`, Converse API, SigV4 with the same credentials as S3). It passed a live smoke test against Bedrock in ap-south-1 on 2026-12-04 (the `bedrock-smoke` workflow, below). `AI_MODE=simulator` needs no Bedrock access. To try it: set `AI_MODE=live` and `SANDBOX_MODE=false`, request model access per model in the console (Bedrock, Model access) in a region that offers the model, (the stack already gives the host role `bedrock:InvokeModel`). The default model id is Claude Haiku 4.5 through the India inference profile, `in.anthropic.claude-haiku-4-5-20251001-v1:0` (Claude 3 Haiku ended in `ap-south-1` on 2026-11-13); set `AI_TEXT_MODEL_ID` and `AI_VISION_MODEL_ID` to use another. Check the id with `aws bedrock list-inference-profiles --region ap-south-1` and run one live call before switching `AI_MODE=live`. Each call's output limit is its purpose's `maxOutputTokens` in `prompts/<purpose>/budget.json`. Without region or credentials the app keeps the simulators.

**Live smoke test (run once before `AI_MODE=live`).** `scripts/smoke/bedrock-live.ts` makes the live calls with the same adapter and checks the app uses: one `chat_extract` call over a 10-line synthetic Hinglish chat through the AI Gateway (schema check and quote check), and one synthetic card photo through `card_read` (Bedrock vision) and then `card_extract`. It prints the model id, latency, input and output tokens, each check, the facts and the card fields. It never prints credentials, headers or prompts. It exits 0 only when both calls pass, 1 when either fails, and 2 (with help) when the region or credentials are missing. It is not part of `npm test`, and it ships in the image (`scripts/` is in the build context, `tests/` is not). The one-line run on the host:

```
AWS_REGION=ap-south-1 AP_CREDENTIALS_SOURCE=ec2 node --experimental-strip-types scripts/smoke/bedrock-live.ts
```

On the server, run it inside a container, which has Node and the instance role: `cd /opt/actionpotential && sudo docker compose exec -e AWS_REGION=ap-south-1 -e AP_CREDENTIALS_SOURCE=ec2 web node --experimental-strip-types scripts/smoke/bedrock-live.ts`, or run the `bedrock-smoke` workflow on `main` (Actions tab), which sends that command through SSM with the deploy role and prints the result. It only reads synthetic data and does not change `AI_MODE` or `SANDBOX_MODE`. Elsewhere, set `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN` for a role with `bedrock:InvokeModel` instead of `AP_CREDENTIALS_SOURCE=ec2`. `AI_TEXT_MODEL_ID` and `AI_VISION_MODEL_ID` choose the models (default as above). The repo's sample card photo has grey bars, not printed words, so a model that answers "unreadable" for it passes; to check the card fields too, set `AP_SMOKE_CARD` to a photo (PNG or JPEG, up to 10 MB) of a card you made with synthetic details, and then the fields must be read. A 403 means model access is not granted for that model in this region.

## 7. Database users and connection strings

Get the admin password: Secrets Manager, open the secret named in `DbSecretArn`, Retrieve secret value, copy `password`. If it contains characters such as `@` or `/`, URL-encode them in the strings below.

Use `sslmode=verify-full`. node-postgres 8 treats `sslmode=require` the same way (it prints a warning), so both check the server certificate. The images trust the Amazon RDS CA bundle through `NODE_EXTRA_CA_CERTS=/etc/ssl/rds/global-bundle.pem`, so no other setting is needed.

Admin string (for `DATABASE_MIGRATION_URL`):

```
postgres://ap_admin:<admin password>@<DbEndpoint>:5432/actionpotential?sslmode=verify-full
```

The migrations create the roles `ap_app` and `ap_web_login` without login. You add one login user for each, after the first migration has run (section 9, step 3), and choose their passwords yourself:

```
CREATE ROLE ap_app_login LOGIN PASSWORD '<password 1>' IN ROLE ap_app;
CREATE ROLE ap_web_login_user LOGIN PASSWORD '<password 2>' IN ROLE ap_web_login;
```

Then set:

- `DATABASE_URL` = `postgres://ap_app_login:<password 1>@<DbEndpoint>:5432/actionpotential?sslmode=verify-full`
- `AUTH_DATABASE_URL` = `postgres://ap_web_login_user:<password 2>@<DbEndpoint>:5432/actionpotential?sslmode=verify-full`
- `DATABASE_MIGRATION_URL` = the admin string above

Run SQL from the server, because the database accepts connections only from it: `aws ssm start-session --target <InstanceId>`, then `sudo docker run --rm -it postgres:16 psql "<admin string>"`.

Unverified risk: `scripts/migrate.ts` expects the connecting role to be able to `SET ROLE ap_migrator`. On RDS (PostgreSQL 16) the admin user is not a superuser, so run this once in psql before the first migration:

```
CREATE ROLE ap_migrator NOLOGIN NOBYPASSRLS;
GRANT ap_migrator TO ap_admin;
```

Migration 0001 skips creating a role that exists. If a migration still fails on a permission error, send the error text to the developer.

**Migrations 0001 to 0035.** `db/migrations` holds 0001 to 0035. Every deploy runs `scripts/migrate.ts`, which applies the ones not yet applied, in order; a second run applies nothing. The first deploy applied 0001 to 0016; the next deploy applies the rest, up to 0035 (Expo Mode captures and demo users, review actions, won and lost stages, outcomes, the fact model, erasure, MCP key revoke, invites, plans and billing, capture timing, AI usage, guardian requests, badge QR and voice notes, the operator tables and heartbeats, and the operator functions). Three of them add roles without login: `ap_eraser` (0025, owns the erasure function), `ap_ops` (0029, for the operator console) and `ap_ops_definer` (0035, owns the operator functions). Only `ap_ops` needs a login user, and only when you turn the console on ([The operator console](#the-operator-console-ops)). Migrations are forward-only, so take a manual snapshot of the database in the RDS console before a deploy that applies new ones.

## 8. Domain and DNS

1. Buy or pick a domain (OWNER DECISION 8, recorded in `docs/decisions.md` once you decide). Any registrar works.
2. At the DNS provider create an **A record**: name = your host (for example `app`), value = the `ElasticIp` stack output. TTL 300.
3. Wait until `nslookup app.yourdomain.in` shows that address. Caddy can only get its certificate after this resolves, and ports 80 and 443 are already open.
4. Make sure the `DOMAIN` and `APP_BASE_URL` parameters match.

### Moving to a new domain

The live site moved from `13-234-126-183.sslip.io` to `actionpotential.axontrigger.com` on 2026-12-04 (OWNER DECISION 8).
The old address keeps working: Caddy redirects it, so receipt and withdraw links issued under it still open. In order:

1. DNS: an **A record** `actionpotential` in the `axontrigger.com` zone, value `13.234.126.183` (the `ElasticIp` output), TTL
   300. Wait until `nslookup actionpotential.axontrigger.com` answers with that address.
2. The stack, with the new host for the upload CORS rule: `npx cdk deploy ... -c domain=actionpotential.axontrigger.com`
   (the other `-c` values as in section 5).
3. The parameters:
   ```
   aws ssm put-parameter --region ap-south-1 --name /actionpotential/DOMAIN --type String --value 'actionpotential.axontrigger.com' --overwrite
   aws ssm put-parameter --region ap-south-1 --name /actionpotential/APP_BASE_URL --type String --value 'https://actionpotential.axontrigger.com' --overwrite
   aws ssm put-parameter --region ap-south-1 --name /actionpotential/PREVIOUS_SITE --type String --value '13-234-126-183.sslip.io' --overwrite
   ```
4. Deploy the app (section 9 or 9a). Caddy gets the certificate for the new host on its first request.
5. In GitHub, change the repository variable `PUBLIC_URL` to `https://actionpotential.axontrigger.com`.

## 9. First deploy

Do sections 1 to 6 first.

1. Log in and push (from the repository root, with `AWS_PROFILE` set):

   ```
   scripts/deploy/push-and-deploy.sh <InstanceId>
   ```

   The script builds three ARM64 images, pushes them to ECR, and sends one SSM command to the server. The server loads the parameters into `/opt/actionpotential/.env`, pulls the images, runs migrations in a one-off `web` container, starts everything and polls `http://127.0.0.1:3000/api/health` for two minutes. If the check fails it restarts the previous images.
2. Set `DATABASE_MIGRATION_URL` (section 7) before this first run; the script stops without it. On the first run the migrations succeed but the health check fails, because `DATABASE_URL` and `AUTH_DATABASE_URL` cannot be set until the login users from section 7 exist. That is expected.
3. Do the psql step in section 7 and set the three database parameters.
4. Run the same script again. It finishes with `deploy: healthy on <tag>`.
5. Check from your computer: `curl -i https://app.yourdomain.in/api/health` returns 200 with JSON. `curl -I http://app.yourdomain.in` returns a redirect to `https://`.

To redeploy an image that is already in ECR without the long rebuild (for example after fixing a parameter), skip the build and give the tag: `SKIP_BUILD=1 scripts/deploy/push-and-deploy.sh <InstanceId> <tag>`. The tag is required in that case. A change to the `Dockerfile` or the code still needs a normal run.

Logs: CloudWatch, log group `/actionpotential/app`. A shell on the server: `aws ssm start-session --target <InstanceId>`, then `cd /opt/actionpotential && sudo docker compose ps`.

Later deploys are the same single command. Rollback: migrations are forward-only and are not undone; images roll back automatically when the health check fails, or deploy an older tag by hand: `scripts/deploy/push-and-deploy.sh <InstanceId> <old-tag>` (rebuilds that tag from the current checkout, so check out the old commit first).

## 9a. Deploy from GitHub Actions (OIDC)

The workflow `.github/workflows/deploy.yml` runs the same `push-and-deploy.sh` on a GitHub ARM64 runner. It gets short-lived AWS credentials through GitHub OIDC, so no AWS keys are stored in GitHub. It runs only when you start it. Not yet run against real AWS.

Who may use the role: the stack role `actionpotential-github-deployer` trusts only tokens with audience `sts.amazonaws.com` and subject `repo:swaasthsewa/ActionPotential:ref:refs/heads/main`, or the same in GitHub's immutable form `repo:swaasthsewa@252626859/ActionPotential@1478157522:ref:refs/heads/main` (this repository has immutable subjects on, and they cannot be switched off). Runs on other branches, from forks or from other repositories are refused. The workflow stops early on any branch other than `main`. The role can push to the three ECR repositories, send `AWS-RunShellScript` to the stack's instance and read the command result. Nothing else.

1. Deploy the stack update from your computer with the same values as section 5 (keep `-c dbBackupDays=1 -c instanceType=t4g.small` if you used them). An account has only one GitHub OIDC provider. If `aws iam list-open-id-connect-providers` already lists `token.actions.githubusercontent.com`, add `-c githubOidcProviderArn=arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com` so the stack uses it. Without this the deploy fails with "already exists".
2. In GitHub, open Settings, Secrets and variables, Actions, **Variables** and add: `AWS_DEPLOY_ROLE_ARN` = stack output `GitHubDeployRoleArn`, `AP_INSTANCE_ID` = stack output `InstanceId`, optionally `AWS_REGION` (default `ap-south-1`) and `PUBLIC_URL` (for example `https://app.yourdomain.in`, for the final HTTPS check). No secrets are needed.
3. Merge the workflow to `main`. Then open Actions, **deploy**, Run workflow, select branch `main`. Leave `image_tag` empty to build the current commit, or give a tag already in ECR to redeploy it without a build.

Keep the job without `environment:`, and keep the repository's default OIDC subject format. Either change alters the token subject, and AWS then refuses the role.

## 10. Rough monthly cost (ap-south-1, always on, list prices, verify in the AWS Pricing Calculator)

| Item | USD per month |
|---|---|
| EC2 `t4g.medium` | about 25 |
| EC2 `t4g.small` (Free plan option) | about 12 |
| EBS 30 GB gp3 | about 3 |
| Public IPv4 address (Elastic IP) | about 4 |
| RDS `db.t4g.micro` | about 14 |
| RDS storage 20 GB gp3 | about 3 |
| CloudWatch logs and alarms | 2 to 4 |
| S3, ECR, Secrets Manager, data out | 1 to 3 |
| Total | about 50 to 55 |

Set the budget limit (value 5) a little above this, for example 60. New accounts may get free-tier credits that lower the first months.

## 11. Teardown

1. Back up anything you need: take a manual RDS snapshot and export data.
2. Empty the S3 bucket and the three ECR repositories (the stack keeps them on delete so data is not lost by accident): delete the images and objects in the console, then delete the buckets and repositories.
3. `cd infra && npx cdk destroy -c account=<ACCOUNT_ID> -c budgetEmail=<EMAIL> -c budgetLimitUsd=60 -c domain=<DOMAIN>`. The database makes a final snapshot (delete it later if you do not want it, or it keeps costing a few cents).
4. Delete the parameters: `aws ssm delete-parameters-by-path` is not available, so delete them in the console (Parameter Store, filter `/actionpotential/`).
5. Remove the DNS record. Optionally close the AWS account.

## Where the pieces are

- CDK app and tests: `infra/` (`parameters.json` is the list of settings).
- `Dockerfile` (targets `web`, `worker`, `scheduler`), `docker-compose.yml`, `Caddyfile`.
- `scripts/deploy/push-and-deploy.sh` (your computer), `deploy.sh` and `load-env.sh` (the server).
- Static checks: `tests/unit/deploy-assets.test.ts`.
