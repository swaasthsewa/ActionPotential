// Bedrock model ids (CR-02 W3-L4, CR2-R38.1, CR-A03). Pure: no node: imports, so src/platform/config may import it for the
// AI_TEXT_MODEL_ID and AI_VISION_MODEL_ID checks and their defaults.
//
// Claude 3 Haiku ended in ap-south-1 on 2026-11-13, so the default is Claude Haiku 4.5 through the India geographic inference
// profile, which keeps the call inside India's Regions. Check the id with
// `aws bedrock list-inference-profiles --region ap-south-1` and run a live smoke test before AI_MODE=live (docs/aws-setup.md).

/** Claude Haiku 4.5 through Bedrock's India geographic cross-Region inference profile. */
export const INDIA_HAIKU_4_5_PROFILE = "in.anthropic.claude-haiku-4-5-20251001-v1:0";

export const DEFAULT_TEXT_MODEL_ID = INDIA_HAIKU_4_5_PROFILE;
export const DEFAULT_VISION_MODEL_ID = INDIA_HAIKU_4_5_PROFILE;

/**
 * A Bedrock model id, inference profile id or ARN: `provider.model[:version]` (anthropic.claude-...), a profile with a
 * geography prefix (in., apac., global.), or `arn:aws...:bedrock:<region>:<account>:<inference-profile|...>/<id>`. At most 256
 * characters of letters, digits and `. : / _ -`; no `..` and no leading or trailing separator.
 */
const MODEL_ID = /^(?:arn:aws(?:-[a-z]+)*:bedrock:[a-z0-9-]*:\d{0,12}:[a-z-]+\/[A-Za-z0-9][A-Za-z0-9.:_-]*|[a-z0-9-]+(?:\.[A-Za-z0-9_-]+)+(?::[A-Za-z0-9_-]+)*)$/;

export function isModelId(v: string): boolean {
  return v.length <= 256 && !v.includes("..") && MODEL_ID.test(v);
}
