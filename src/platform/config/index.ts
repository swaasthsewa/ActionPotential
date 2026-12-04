// Config_Module (AC-R27.1, AC-R27.3, AC-R33.3, AC-R49.5): the only reader of process.env.
// Zod is not installed yet, so parseEnv is a small dependency-free validator behind the final interface.
// Swap the body for a Zod schema after npm install (see docs/decisions.md).
// Middleware imports this module in the edge runtime, so it has no node: imports; cidr.ts is pure for the same reason.
import { parseCidrList } from "../../ops/cidr.ts";
// Pure (no node: imports), like this module: the model id rule and defaults (CR2-R38.1) and the upload bucket origin (CR2-R37.1).
import { DEFAULT_TEXT_MODEL_ID, DEFAULT_VISION_MODEL_ID, isModelId } from "../ai-live/models.ts";
import { uploadOrigin } from "../storage/raw-keys.ts";

export interface EnvShape {
  NODE_ENV: "development" | "test" | "production";
  APP_BASE_URL: string;
  SANDBOX_MODE: boolean;
  /** The deployed commit (the image tag, set by docker-compose.yml from IMAGE_TAG). Written with each heartbeat. Default "unknown". */
  APP_COMMIT: string;
  DATABASE_URL: string;
  DATABASE_MIGRATION_URL: string | undefined;
  /** Connection string for the Web process's auth pool, as role ap_web_login. Required by the Web process, unused by the Worker. */
  AUTH_DATABASE_URL: string | undefined;
  AUTH_SECRET: string;
  CONSENT_MASTER_KEY: string;
  AWS_REGION: string | undefined;
  S3_BUCKET: string | undefined;
  AI_MODE: "simulator" | "live";
  /**
   * Bedrock model id, inference profile id or ARN for text purposes (CR2-R38.1, CR-A03). Optional; default Claude Haiku 4.5
   * through the India inference profile (src/platform/ai-live/models.ts).
   */
  AI_TEXT_MODEL_ID: string;
  /** The same for reading card photos (card_read). Optional; default the same India profile. */
  AI_VISION_MODEL_ID: string;
  AI_TEXT_API_KEY: string | undefined;
  AI_VISION_API_KEY: string | undefined;
  AI_SPEECH_API_KEY: string | undefined;
  /**
   * Live voice notes through Amazon Transcribe batch (CR2-R37.2, D8). Optional, default false: the owner switches it on after
   * granting the IAM actions (infra). It takes effect only with live AI outside Sandbox_Mode and an S3 bucket in production
   * (transcribeConfigured in src/platform/ai-live/transcribe.ts); otherwise voice notes keep their current behaviour.
   */
  TRANSCRIBE_ENABLED: boolean;
  AI_DAILY_TOKEN_BUDGET: number;
  /** Rupees per 1,000 input tokens of the configured model (CR-A01). Optional, default 0: the cost then reads 0. */
  AI_COST_PER_1K_INPUT_INR: number;
  /** Rupees per 1,000 output tokens of the configured model (CR-A01). Optional, default 0. */
  AI_COST_PER_1K_OUTPUT_INR: number;
  DEMO_ENABLED: boolean;
  /**
   * Whether /signup, /api/auth/signup, the "Create an account" link, /pricing and /admin offer sign-up (CR2-R2.9, CR2-R8.2,
   * D5). Optional, default false: sign-up stays by invitation until Go live ships.
   */
  SIGNUP_OPEN: boolean;
  /** Demo sign-ins per client address per minute (CR1-R56.9, Addendum 16.12). Optional, default 30, 1 to 10,000. */
  DEMO_SIGNIN_PER_MINUTE: number;
  MCP_KEY_PEPPER: string | undefined;
  /** The sales and pricing contact shown on /pricing (CR1-R52.5). Optional: without it the page says the contact is not set. */
  PUBLIC_CONTACT_EMAIL: string | undefined;
  /** Operator console pool, as role ap_ops (CR1-R53.6). Optional: without it (or the two keys below) the console is off. */
  OPS_DATABASE_URL: string | undefined;
  /** Operator emails allowed to sign in to /ops (CR1-R53.1), trimmed and lower case. Empty when unset. */
  OPS_ALLOWED_EMAILS: readonly string[];
  /** Source addresses and CIDR ranges allowed to open /ops (CR1-R53.1). Empty when unset, which allows every address. */
  OPS_ALLOWED_CIDRS: readonly string[];
  /** AES-256-GCM key for the operators' TOTP secrets (CR1-R53.3): 32 bytes in base64. Secret: never logged. */
  OPS_TOTP_KEY: string | undefined;
}

export interface Config {
  get<K extends keyof EnvShape>(key: K): EnvShape[K];
}

export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`invalid environment: ${problems.join("; ")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

type Env = Record<string, string | undefined>;

export function parseEnv(env: Env): Config {
  const problems: string[] = [];
  const val = (k: string): string | undefined => (env[k] === undefined || env[k] === "" ? undefined : env[k]);
  const required = (k: string, min = 1): string => {
    const v = val(k);
    if (v === undefined) problems.push(`${k} is required`);
    else if (v.length < min) problems.push(`${k} must be at least ${min} characters`);
    return v ?? "";
  };
  const oneOf = <T extends string>(k: string, allowed: readonly T[], dflt?: T): T => {
    const v = val(k);
    if (v === undefined) {
      if (dflt === undefined) problems.push(`${k} is required`);
      return dflt as T;
    }
    if (!(allowed as readonly string[]).includes(v)) problems.push(`${k} must be one of ${allowed.join(", ")}`);
    return v as T;
  };
  const bool = (k: string, dflt: boolean): boolean => {
    const v = val(k);
    if (v === undefined) return dflt;
    if (v !== "true" && v !== "false") problems.push(`${k} must be true or false`);
    return v === "true";
  };
  const url = (k: string): string => {
    const v = required(k);
    if (v) {
      try {
        new URL(v);
      } catch {
        problems.push(`${k} must be a URL`);
      }
    }
    return v;
  };

  // A plain address only: it is shown on a public page and put in a mailto: link, so no spaces, quotes, angle brackets,
  // or the ? & # characters that would change the link.
  const email = (k: string): string | undefined => {
    const v = val(k)?.trim();
    if (v !== undefined && (v.length > 254 || !/^[^\s@<>"'?&#]+@[^\s@<>"'?&#]+\.[a-z]{2,}$/i.test(v))) problems.push(`${k} must be an email address`);
    return v;
  };
  const ops = opsKeys(env, problems);
  // A model id goes into the Bedrock request path: only the shapes isModelId accepts.
  const model = (k: string, dflt: string): string => {
    const v = val(k)?.trim();
    if (v === undefined) return dflt;
    if (!isModelId(v)) problems.push(`${k} must be a Bedrock model id, inference profile id or ARN`);
    return v;
  };

  const nodeEnv = oneOf("NODE_ENV", ["development", "test", "production"] as const);
  // A git sha or image tag: the process_heartbeats.commit check (migration 0034) accepts these characters only.
  const commit = val("APP_COMMIT")?.trim() ?? "unknown";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(commit)) problems.push("APP_COMMIT must be a commit id or image tag (letters, digits, dot, dash, underscore)");
  const budgetRaw = val("AI_DAILY_TOKEN_BUDGET");
  const budget = budgetRaw === undefined ? 100_000 : Number(budgetRaw);
  if (!Number.isInteger(budget) || budget < 0) problems.push("AI_DAILY_TOKEN_BUDGET must be a non-negative integer");
  // A judging team on one network shares an address, so the demo sign-in limit is set here (CR1-R56.9).
  const demoRaw = val("DEMO_SIGNIN_PER_MINUTE")?.trim();
  const demoPerMinute = demoRaw === undefined ? 30 : /^\d+$/.test(demoRaw) ? Number(demoRaw) : Number.NaN;
  if (!Number.isInteger(demoPerMinute) || demoPerMinute < 1 || demoPerMinute > 10_000) problems.push("DEMO_SIGNIN_PER_MINUTE must be a whole number from 1 to 10000");
  // A rate in rupees, for example 0.25: a finite number of at least 0, at most 10,000 per 1,000 tokens.
  const rate = (k: string): number => {
    const v = val(k)?.trim();
    if (v === undefined) return 0;
    const n = /^\d+(\.\d+)?$/.test(v) ? Number(v) : Number.NaN;
    if (!Number.isFinite(n) || n > 10_000) problems.push(`${k} must be a number of rupees from 0 to 10000`);
    return Number.isFinite(n) ? n : 0;
  };

  const shape: EnvShape = {
    NODE_ENV: nodeEnv,
    APP_BASE_URL: url("APP_BASE_URL"),
    SANDBOX_MODE: bool("SANDBOX_MODE", true),
    APP_COMMIT: commit,
    DATABASE_URL: url("DATABASE_URL"),
    DATABASE_MIGRATION_URL: val("DATABASE_MIGRATION_URL"),
    AUTH_DATABASE_URL: val("AUTH_DATABASE_URL"),
    AUTH_SECRET: required("AUTH_SECRET", 32),
    CONSENT_MASTER_KEY: required("CONSENT_MASTER_KEY", 32),
    AWS_REGION: val("AWS_REGION"),
    S3_BUCKET: val("S3_BUCKET"),
    AI_MODE: oneOf("AI_MODE", ["simulator", "live"] as const, "simulator"),
    AI_TEXT_MODEL_ID: model("AI_TEXT_MODEL_ID", DEFAULT_TEXT_MODEL_ID),
    AI_VISION_MODEL_ID: model("AI_VISION_MODEL_ID", DEFAULT_VISION_MODEL_ID),
    AI_TEXT_API_KEY: val("AI_TEXT_API_KEY"),
    AI_VISION_API_KEY: val("AI_VISION_API_KEY"),
    AI_SPEECH_API_KEY: val("AI_SPEECH_API_KEY"),
    TRANSCRIBE_ENABLED: bool("TRANSCRIBE_ENABLED", false),
    AI_DAILY_TOKEN_BUDGET: budget,
    AI_COST_PER_1K_INPUT_INR: rate("AI_COST_PER_1K_INPUT_INR"),
    AI_COST_PER_1K_OUTPUT_INR: rate("AI_COST_PER_1K_OUTPUT_INR"),
    DEMO_ENABLED: bool("DEMO_ENABLED", false),
    SIGNUP_OPEN: bool("SIGNUP_OPEN", false),
    DEMO_SIGNIN_PER_MINUTE: Number.isInteger(demoPerMinute) ? demoPerMinute : 30,
    MCP_KEY_PEPPER: val("MCP_KEY_PEPPER"),
    PUBLIC_CONTACT_EMAIL: email("PUBLIC_CONTACT_EMAIL"),
    ...ops,
  };
  if (problems.length) throw new ConfigError(problems);
  return { get: (key) => shape[key] };
}

/** The operator console keys (CR1-R53): what `ops:add-operator` and the middleware need, without the rest of the environment. */
export type OpsEnvShape = Pick<EnvShape, "OPS_DATABASE_URL" | "OPS_ALLOWED_EMAILS" | "OPS_ALLOWED_CIDRS" | "OPS_TOTP_KEY">;

/** A Config reduced to the operator keys. Every Config is one. */
export interface OpsConfig {
  get<K extends keyof OpsEnvShape>(key: K): OpsEnvShape[K];
}

// The operator keys, read and checked the same way for parseEnv and parseOpsEnv. Problems name the key only, never the value.
function opsKeys(env: Env, problems: string[]): OpsEnvShape {
  const val = (k: string): string | undefined => (env[k] === undefined || env[k] === "" ? undefined : env[k]);
  // A comma-separated list; empty entries are dropped.
  const list = (k: string): string[] => (val(k) ?? "").split(",").map((e) => e.trim()).filter((e) => e !== "");
  const url = val("OPS_DATABASE_URL");
  if (url !== undefined) {
    try {
      new URL(url);
    } catch {
      problems.push("OPS_DATABASE_URL must be a URL");
    }
  }
  const emails = list("OPS_ALLOWED_EMAILS").map((e) => e.replace(/[A-Z]/g, (c) => c.toLowerCase()));
  if (emails.some((e) => e.length > 254 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/.test(e))) problems.push("OPS_ALLOWED_EMAILS must be a comma-separated list of email addresses");
  const cidrs = list("OPS_ALLOWED_CIDRS");
  if (parseCidrList(cidrs) === null) problems.push("OPS_ALLOWED_CIDRS must be a comma-separated list of IPv4 or IPv6 addresses or CIDR ranges");
  // 32 bytes in canonical base64 (openssl rand -base64 32): 43 characters, the last carrying 2 zero bits, then one "=".
  const totpKey = val("OPS_TOTP_KEY")?.trim();
  if (totpKey !== undefined && !/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(totpKey)) problems.push("OPS_TOTP_KEY must be 32 bytes in base64 (openssl rand -base64 32)");
  return { OPS_DATABASE_URL: url, OPS_ALLOWED_EMAILS: emails, OPS_ALLOWED_CIDRS: cidrs, OPS_TOTP_KEY: totpKey };
}

/** The operator keys alone, with the same checks as parseEnv. Throws ConfigError. */
export function parseOpsEnv(env: Env): OpsConfig {
  const problems: string[] = [];
  const shape = opsKeys(env, problems);
  if (problems.length) throw new ConfigError(problems);
  return { get: (key) => shape[key] };
}

/**
 * The operator keys from the process environment, for `npm run ops:add-operator` (which runs on the server without the Web's
 * whole environment) and for proxy.ts (which must not parse or require the rest). Throws ConfigError.
 */
export function loadOpsConfig(): OpsConfig {
  // Each key is named, not the whole object: the edge runtime of the middleware is only sure to provide named keys.
  return parseOpsEnv({
    OPS_DATABASE_URL: process.env.OPS_DATABASE_URL,
    OPS_ALLOWED_EMAILS: process.env.OPS_ALLOWED_EMAILS,
    OPS_ALLOWED_CIDRS: process.env.OPS_ALLOWED_CIDRS,
    OPS_TOTP_KEY: process.env.OPS_TOTP_KEY,
  });
}

/** The per-model AI cost rates for the Gateway and the card reader (CR-A01), in rupees per 1,000 tokens. */
export function aiCostRates(config: Config): { inputPer1kInr: number; outputPer1kInr: number } {
  return { inputPer1kInr: config.get("AI_COST_PER_1K_INPUT_INR"), outputPer1kInr: config.get("AI_COST_PER_1K_OUTPUT_INR") };
}

/**
 * The operator console (/ops, CR1-R53) is on only when its pool, at least one allowed email and the TOTP key are all set.
 * Otherwise the zone answers as if it did not exist. OPS_ALLOWED_CIDRS is optional and does not switch the console on.
 */
export function opsEnabled(config: OpsConfig): boolean {
  return config.get("OPS_DATABASE_URL") !== undefined && config.get("OPS_ALLOWED_EMAILS").length > 0 && config.get("OPS_TOTP_KEY") !== undefined;
}

/** The Web process signs people in through the ap_web_login pool, so it cannot run without AUTH_DATABASE_URL (the Worker does not need it). */
export function assertWebConfig(config: Config): void {
  const problems: string[] = [];
  if (!config.get("AUTH_DATABASE_URL")) problems.push("AUTH_DATABASE_URL is required for the Web process");
  if (!config.get("DATABASE_URL")) problems.push("DATABASE_URL is required for the Web process");
  if (problems.length) throw new ConfigError(problems);
}

/** The one place the process environment is read (AC-R27.1). Entry points call this and pass the result down. */
export function loadConfig(): Config {
  return parseEnv(process.env);
}

/**
 * The upload bucket's https origin for the upload pages' connect-src (CR2-R37.1), for the Next.js middleware, which must not
 * parse the whole environment. Only in production, where the Web process issues presigned uploads; empty otherwise.
 */
export function uploadOriginsFromEnv(): string[] {
  if (process.env.NODE_ENV !== "production") return [];
  const o = uploadOrigin(process.env.S3_BUCKET, process.env.AWS_REGION);
  return o ? [o] : [];
}

/** NODE_ENV alone, for the Next.js middleware, which must not parse (or require) the whole environment. */
export const nodeEnvFromEnv = (): string | undefined => process.env.NODE_ENV;
/** True in the Next.js Node.js runtime (not the edge runtime). */
export const isNodeRuntime = (): boolean => process.env.NEXT_RUNTIME === "nodejs";

/** True when AP_CREDENTIALS_SOURCE=ec2 (set in docker-compose.yml): AWS credentials come from the EC2 instance role. Not an EnvShape key. */
export function ec2CredentialsFromEnv(): boolean {
  return process.env.AP_CREDENTIALS_SOURCE === "ec2";
}

/**
 * The MCP_Key the MCP_Server process presents for every call (AC-R19.2). Read only by `mcp/main.ts`; the Kiro power passes it
 * by environment reference. Not an EnvShape key: the Web process and the Worker never need it.
 */
export function mcpKeyFromEnv(): string | undefined {
  const v = process.env.MCP_KEY;
  return v === undefined || v === "" ? undefined : v;
}

/** ECS injects this path for task-role credentials; S3 credentials resolve from it in composition. */
export function ecsCredentialsUriFromEnv(): string | undefined {
  const v = process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI;
  return v === undefined || v === "" ? undefined : v;
}

/** The variables the Bedrock live smoke test reads (scripts/smoke/bedrock-live.ts, CR-02 W5-07). Not EnvShape keys: no process reads them. */
export const BEDROCK_SMOKE_VARS = ["AWS_REGION", "AP_CREDENTIALS_SOURCE", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AI_TEXT_MODEL_ID", "AI_VISION_MODEL_ID", "AP_SMOKE_CARD"] as const;

export function bedrockSmokeEnvFromEnv(): Partial<Record<(typeof BEDROCK_SMOKE_VARS)[number], string>> {
  return Object.fromEntries(BEDROCK_SMOKE_VARS.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]])));
}
