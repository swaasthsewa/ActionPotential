// View-model for the operator console Flags tab (CR-01 task 59.1; CR1-R54.5; design "Flags view"). Pure and read-only:
// the console has no write path for a flag. Each row shows a value of src/platform/config and where it is set.
//   * Flags set by an SSM parameter: DEMO_ENABLED, AI_MODE, SANDBOX_MODE, SIGNUP_OPEN (CR2-R8.2) and the budgets
//     (AI_DAILY_TOKEN_BUDGET and the cost rates, in ₹ with Indian grouping, CR2-R16.1). The parameter name is the manifest's path and the key, as scripts/deploy/load-env.sh maps them
//     (/actionpotential/AUTH_SECRET becomes AUTH_SECRET), read from infra/parameters.json.
//   * The Bedrock text and vision model ids are SSM parameters too (AI_TEXT_MODEL_ID, AI_VISION_MODEL_ID; CR2-R38.1), with
//     the India Claude Haiku 4.5 profile as the default.
//   * Settings fixed in the code, with no parameter: the Amazon Transcribe model. The row says so rather than naming a
//     parameter that does not exist.
// Only the keys listed in SSM_FLAGS appear, each must be a non-secret parameter in the manifest, and a key the manifest marks
// secret is never shown (tests/unit/ops-flags.test.ts checks both). No secret value can reach this page.
import type { EnvShape } from "../platform/config/index.ts";
import { TRANSCRIBE_MODEL } from "../platform/ai-live/transcribe.ts";
import { formatRate, rateE4 } from "../ops/costing.ts";
import { tokensText } from "./admin-ai-usage.ts";

export interface ParameterManifest {
  path: string;
  parameters: readonly { name: string; secret: boolean }[];
}

/** The non-secret config keys the tab shows, in order. */
export const SSM_FLAGS = ["DEMO_ENABLED", "AI_MODE", "SANDBOX_MODE", "SIGNUP_OPEN", "AI_TEXT_MODEL_ID", "AI_VISION_MODEL_ID", "AI_DAILY_TOKEN_BUDGET", "AI_COST_PER_1K_INPUT_INR", "AI_COST_PER_1K_OUTPUT_INR"] as const;
export type SsmFlag = (typeof SSM_FLAGS)[number];

type FlagConfig = { get<K extends SsmFlag>(key: K): EnvShape[K] };

export type FlagSource = { kind: "ssm"; parameter: string } | { kind: "code"; where: string };

export interface FlagRow {
  /** The config key, or a name for a setting fixed in the code. */
  key: string;
  label: string;
  value: string;
  note: string;
  source: FlagSource;
  /** The words of the "Set by" cell. */
  setBy: string;
}

export interface FlagGroup {
  id: "switches" | "budgets" | "fixed";
  title: string;
  rows: FlagRow[];
}

const onOff = (v: boolean): string => (v ? "On (true)" : "Off (false)");
/** A cost rate as "₹0.25 per 1,000 tokens", Indian grouping, the decimals as set (at most four). */
export const rupees = (n: number): string => `${formatRate(rateE4(n))} per 1,000 tokens`;

/** The SSM parameter name of a config key, as the infra writes it: `<path>/<key>`. Null when the manifest has no such entry. */
export function parameterName(manifest: ParameterManifest, key: string): string | null {
  const p = manifest.parameters.find((e) => e.name === key);
  return p && !p.secret ? `${manifest.path.replace(/\/+$/, "")}/${p.name}` : null;
}

export const isSecretKey = (manifest: ParameterManifest, key: string): boolean => manifest.parameters.some((p) => p.name === key && p.secret);

export const CODE_ONLY = "Set in the code; no SSM parameter changes it.";

export function flagsView(config: FlagConfig, manifest: ParameterManifest): { groups: FlagGroup[]; aiLive: boolean } {
  const aiLive = !config.get("SANDBOX_MODE") && config.get("AI_MODE") === "live";
  const ssm = (key: SsmFlag, label: string, value: string, note: string): FlagRow | null => {
    if (isSecretKey(manifest, key)) return null;
    const parameter = parameterName(manifest, key);
    return {
      key,
      label,
      value,
      note,
      source: parameter ? { kind: "ssm", parameter } : { kind: "code", where: "No SSM parameter is listed for this key in infra/parameters.json." },
      setBy: parameter ?? "No SSM parameter is listed for this key in infra/parameters.json.",
    };
  };
  const code = (key: string, label: string, value: string, note: string, where: string): FlagRow => ({ key, label, value, note, source: { kind: "code", where }, setBy: `${CODE_ONLY} ${where}` });
  const modelNote = aiLive ? "In use: AI_MODE is live and SANDBOX_MODE is off." : "Not in use now: the Simulators answer, because AI_MODE is not live or SANDBOX_MODE is on.";
  const keep = (rows: (FlagRow | null)[]): FlagRow[] => rows.filter((r): r is FlagRow => r !== null);
  return {
    aiLive,
    groups: [
      {
        id: "switches",
        title: "Switches",
        rows: keep([
          ssm("DEMO_ENABLED", "Demo copies", onOff(config.get("DEMO_ENABLED")), "When on, /demo signs a visitor in to a private demo copy of the sample workspace."),
          ssm("AI_MODE", "AI mode", config.get("AI_MODE"), "simulator: the Simulators answer every AI call. live: the AI Gateway calls the models below."),
          ssm("SANDBOX_MODE", "Sandbox mode", onOff(config.get("SANDBOX_MODE")), "When on, the site is a sandbox: no live model is called, whatever AI_MODE says."),
          ssm(
            "SIGNUP_OPEN",
            "Sign-up mode",
            config.get("SIGNUP_OPEN") ? "Open (true)" : "Closed (false)",
            config.get("SIGNUP_OPEN")
              ? "Anyone may create a workspace at /signup with an email and a password."
              : "Nobody can create a workspace at /signup. /pricing asks a business to write to the sales contact instead.",
          ),
        ]),
      },
      {
        id: "budgets",
        title: "Budgets",
        rows: keep([
          ssm("AI_DAILY_TOKEN_BUDGET", "Daily AI token ceiling", `${tokensText(config.get("AI_DAILY_TOKEN_BUDGET"))} tokens`, "Per workspace and UTC day. The AI Gateway refuses calls past it."),
          ssm("AI_COST_PER_1K_INPUT_INR", "Cost rate for input tokens", rupees(config.get("AI_COST_PER_1K_INPUT_INR")), "Used for the cost estimates. 0 means no rate is set."),
          ssm("AI_COST_PER_1K_OUTPUT_INR", "Cost rate for output tokens", rupees(config.get("AI_COST_PER_1K_OUTPUT_INR")), "Used for the cost estimates. 0 means no rate is set."),
        ]),
      },
      {
        id: "fixed",
        title: "Model ids",
        rows: [
          ...keep([ssm("AI_TEXT_MODEL_ID", "Text model", config.get("AI_TEXT_MODEL_ID"), modelNote), ssm("AI_VISION_MODEL_ID", "Vision model", config.get("AI_VISION_MODEL_ID"), modelNote)]),
          code("SPEECH_MODEL_ID", "Speech model", TRANSCRIBE_MODEL, "Amazon Transcribe batch through the upload bucket. It runs only when TRANSCRIBE_ENABLED is true with live AI and an S3 bucket; otherwise, with live AI, voice notes cannot be turned into text.", "src/platform/ai-live/transcribe.ts"),
        ],
      },
    ],
  };
}
