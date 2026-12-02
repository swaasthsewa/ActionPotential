// Config_Module (AC-R27.1, AC-R27.3, AC-R33.3, AC-R49.5): the only reader of process.env.
// Zod is not installed yet, so parseEnv is a small dependency-free validator behind the final interface.
// Swap the body for a Zod schema after npm install (see docs/decisions.md).
export interface EnvShape {
  NODE_ENV: "development" | "test" | "production";
  APP_BASE_URL: string;
  SANDBOX_MODE: boolean;
  DATABASE_URL: string;
  DATABASE_MIGRATION_URL: string | undefined;
  /** Connection string for the Web process's auth pool, as role ap_web_login. Required by the Web process, unused by the Worker. */
  AUTH_DATABASE_URL: string | undefined;
  AUTH_SECRET: string;
  CONSENT_MASTER_KEY: string;
  AWS_REGION: string | undefined;
  S3_BUCKET: string | undefined;
  AI_MODE: "simulator" | "live";
  AI_TEXT_API_KEY: string | undefined;
  AI_VISION_API_KEY: string | undefined;
  AI_SPEECH_API_KEY: string | undefined;
  AI_DAILY_TOKEN_BUDGET: number;
  DEMO_ENABLED: boolean;
  MCP_KEY_PEPPER: string | undefined;
  /** The sales and pricing contact shown on /pricing (CR1-R52.5). Optional: without it the page says the contact is not set. */
  PUBLIC_CONTACT_EMAIL: string | undefined;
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

  const nodeEnv = oneOf("NODE_ENV", ["development", "test", "production"] as const);
  const budgetRaw = val("AI_DAILY_TOKEN_BUDGET");
  const budget = budgetRaw === undefined ? 100_000 : Number(budgetRaw);
  if (!Number.isInteger(budget) || budget < 0) problems.push("AI_DAILY_TOKEN_BUDGET must be a non-negative integer");

  const shape: EnvShape = {
    NODE_ENV: nodeEnv,
    APP_BASE_URL: url("APP_BASE_URL"),
    SANDBOX_MODE: bool("SANDBOX_MODE", true),
    DATABASE_URL: url("DATABASE_URL"),
    DATABASE_MIGRATION_URL: val("DATABASE_MIGRATION_URL"),
    AUTH_DATABASE_URL: val("AUTH_DATABASE_URL"),
    AUTH_SECRET: required("AUTH_SECRET", 32),
    CONSENT_MASTER_KEY: required("CONSENT_MASTER_KEY", 32),
    AWS_REGION: val("AWS_REGION"),
    S3_BUCKET: val("S3_BUCKET"),
    AI_MODE: oneOf("AI_MODE", ["simulator", "live"] as const, "simulator"),
    AI_TEXT_API_KEY: val("AI_TEXT_API_KEY"),
    AI_VISION_API_KEY: val("AI_VISION_API_KEY"),
    AI_SPEECH_API_KEY: val("AI_SPEECH_API_KEY"),
    AI_DAILY_TOKEN_BUDGET: budget,
    DEMO_ENABLED: bool("DEMO_ENABLED", false),
    MCP_KEY_PEPPER: val("MCP_KEY_PEPPER"),
    PUBLIC_CONTACT_EMAIL: email("PUBLIC_CONTACT_EMAIL"),
  };
  if (problems.length) throw new ConfigError(problems);
  return { get: (key) => shape[key] };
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
