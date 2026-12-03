// View-model for the operator console Limits tab (CR-01 task 63.1; CR1-R56.1, CR1-R56.5, CR1-R56.7, CR1-R55.2). Pure.
// A matrix of the plan versions that are drafts or published (columns, in display order, newest version first) and the 11
// limit keys (rows), each cell the value in plain words and the mode, or "Not limited". Retired versions are left out and
// counted. Only a draft's limits can change (plan_limits_draft_only), so each draft gets its own edit form below the matrix:
// for every key a value and a mode, posted to /api/ops/limits (src/ops/console-actions.ts). A key left blank keeps what it
// has. A key with no value yet gets the suggested mode of OD-Z = A preselected (CR1-R56.7). The words say what each mode does
// and how each key is counted, so the Operator does not need the requirements to fill the form in.
import { KEY_CLASS, LIMIT_KEYS, type KeyClass, type LimitKey, type LimitMode } from "../platform/limits/index.ts";
import type { OpsPlanVersion } from "../ops/pg-store.ts";
import { limitFieldNames } from "../ops/console-forms.ts";
import { LIMIT_LABELS, limitValueText } from "./pricing.ts";
import { codesInOrder } from "./ops-plans.ts";
import { codeText, COMMON_ERRORS, STATE_LABELS, STATE_PILLS, versionTitle } from "./ops-catalogue.ts";
import { countText } from "./ops-format.ts";

export const LIMITS_PATH = "/ops/limits";

export const LIMIT_NOTICES = {
  limits_saved: "The draft's limits were saved. Publish the draft on the Plans and pricing tab to use them.",
} as const;
export type LimitNotice = keyof typeof LIMIT_NOTICES;

export const LIMIT_ERRORS = {
  ...COMMON_ERRORS,
  bad_limit: "Each limit is a whole number of 0 or more, with at most 12 digits and no commas, and a mode of hard or soft. Leave a value blank to keep it as it is.",
  no_change: "No value was filled in, so nothing was changed.",
  not_draft: "Only a draft's limits can change. Edit the published version as a new draft version on the Plans and pricing tab first.",
  no_plan: "That plan version no longer exists, so nothing was changed.",
} as const;
export type LimitError = keyof typeof LIMIT_ERRORS;

export const limitNoticeText = (code: string | undefined): string | null => codeText(LIMIT_NOTICES, code);
export const limitErrorText = (code: string | undefined): string | null => codeText(LIMIT_ERRORS, code);

export const MODE_WORDS: readonly { mode: LimitMode; label: string; text: string }[] = [
  {
    mode: "hard",
    label: "Hard",
    text: "At the limit the action is refused. The workspace is told why, when the count resets and what to do, for example to ask for a plan change.",
  },
  {
    mode: "soft",
    label: "Soft",
    text: "The action always goes ahead. Use past the limit is recorded as overage for the statement, and nothing is refused.",
  },
];

export const MATRIX_NOTES: readonly string[] = [
  "A key with no value is not limited.",
  "The AI budget per day is also capped by AI_DAILY_TOKEN_BUDGET for every workspace, whatever the plan says.",
  "No limit ever blocks the receipt page, withdrawal, export, erasure, the visitor consent form or the consent checks. A visitor form past the capture limit is stored and counted.",
];

const CLASS_WORDS: Readonly<Record<KeyClass, string>> = {
  month: "Counted per calendar month (UTC), reset on the 1st",
  day: "Counted per day (UTC), reset at midnight",
  minute: "Counted per minute by the App, never stored",
  standing: "What the workspace holds now; never resets by itself",
  per_action: "The size of each file; nothing adds up",
};

/** The suggested mode of OD-Z = A (CR1-R56.7): these keys hard, captures and storage soft, the rest hard. */
export const SUGGESTED_MODE: Readonly<Record<LimitKey, LimitMode>> = {
  members: "hard",
  events_active: "hard",
  captures_month: "soft",
  imports_month: "hard",
  import_max_mb: "hard",
  ai_tokens_day: "hard",
  ai_tokens_month: "hard",
  mcp_keys: "hard",
  mcp_calls_minute: "hard",
  api_calls_minute: "hard",
  storage_mb: "soft",
};

export interface LimitColumn {
  id: string;
  title: string;
  stateLabel: string;
  pill: string;
}

export interface LimitCell {
  value: string;
  /** "Hard" or "Soft", or null when the key is not limited. */
  mode: string | null;
}

export interface LimitRow {
  key: LimitKey;
  label: string;
  hint: string;
  counted: string;
  cells: LimitCell[];
}

export interface DraftLimitField {
  key: LimitKey;
  label: string;
  counted: string;
  valueName: string;
  modeName: string;
  /** The current value as text, or "" when the key is not limited. */
  value: string;
  mode: LimitMode;
  /** "Now 500 a month, hard", or "Now not limited". */
  now: string;
}

export interface DraftLimitsForm {
  id: string;
  title: string;
  fields: DraftLimitField[];
}

export interface LimitsView {
  columns: LimitColumn[];
  rows: LimitRow[];
  drafts: DraftLimitsForm[];
  retiredNote: string | null;
  empty: string | null;
  noDrafts: string | null;
  notice: string | null;
  error: string | null;
}

const MODE_LABEL: Readonly<Record<LimitMode, string>> = { hard: "Hard", soft: "Soft" };

export function limitsView(plans: readonly OpsPlanVersion[], query: { notice?: string; error?: string }): LimitsView {
  const order = codesInOrder(plans);
  const shown = plans
    .filter((p) => p.state !== "retired")
    .sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code) || b.version - a.version);
  const retired = plans.length - shown.length;
  const rows = LIMIT_KEYS.map(
    (key): LimitRow => ({
      key,
      label: LIMIT_LABELS[key].label,
      hint: LIMIT_LABELS[key].hint,
      counted: CLASS_WORDS[KEY_CLASS[key]],
      cells: shown.map((p) => {
        const l = p.limits[key];
        return l ? { value: limitValueText(key, l.value), mode: MODE_LABEL[l.mode] } : { value: "Not limited", mode: null };
      }),
    }),
  );
  const drafts = shown
    .filter((p) => p.state === "draft")
    .map(
      (p): DraftLimitsForm => ({
        id: p.id,
        title: versionTitle(p),
        fields: LIMIT_KEYS.map((key) => {
          const l = p.limits[key];
          const names = limitFieldNames(key);
          return {
            key,
            label: LIMIT_LABELS[key].label,
            counted: CLASS_WORDS[KEY_CLASS[key]],
            valueName: names.value,
            modeName: names.mode,
            value: l ? String(l.value) : "",
            mode: l?.mode ?? SUGGESTED_MODE[key],
            now: l ? `Now ${limitValueText(key, l.value)}, ${MODE_LABEL[l.mode].toLowerCase()}.` : "Now not limited.",
          };
        }),
      }),
    );
  return {
    columns: shown.map((p) => ({ id: p.id, title: versionTitle(p), stateLabel: STATE_LABELS[p.state], pill: STATE_PILLS[p.state] })),
    rows,
    drafts,
    retiredNote: retired === 0 ? null : `${retired === 1 ? "1 retired version is" : `${countText(retired)} retired versions are`} not shown.`,
    empty: shown.length === 0 ? "There is no draft or published plan version to show." : null,
    noDrafts: drafts.length === 0 ? "No plan has a draft version, so no limits can be changed. Edit a published version as a new draft version on the Plans and pricing tab." : null,
    notice: limitNoticeText(query.notice),
    error: limitErrorText(query.error),
  };
}
