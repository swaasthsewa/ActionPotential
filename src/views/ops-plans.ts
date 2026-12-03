// View-model for the operator console Plans and pricing tab (CR-01 task 62.1; CR1-R55.1, CR1-R55.2, CR1-R55.4). Pure.
// Input: every plan version with its limits (plans(), by display order, code and newest version first) and the workspace
// summary (which version each workspace is on). The page lists one group per plan code in display order, each with its
// versions newest first: state, prices in whole rupees excluding GST, the features shown on /pricing, the limits with value
// and mode, and how many workspaces are on the version. The actions it offers follow the versioning rules of migration 0036:
//   * a draft can be edited (name, description, prices, features), published or retired;
//   * a published version is immutable: "Edit as a new draft version" copies it to version + 1 as a draft (offered only when
//     the code has no draft yet), and it can be retired; workspaces on it keep it until another plan is assigned;
//   * a retired version is shown for the record and offers nothing;
//   * "Move up" and "Move down" change the display order of a whole code (every version of it).
// Limits are edited on the Limits tab (src/views/ops-limits.ts). The forms post to /api/ops/plans (src/ops/console-actions.ts),
// which answers 303 back here with a fixed ?notice= or ?error= code mapped to fixed words below.
import { LIMIT_KEYS } from "../platform/limits/index.ts";
import type { OpsPlanVersion, OpsWorkspaceSummary, PlanState } from "../ops/pg-store.ts";
import { PLAN_FEATURE_MAX_CHARS, PLAN_MAX_FEATURES } from "../ops/pg-store.ts";
import { DESCRIPTION_MAX, NAME_MAX } from "../ops/console-forms.ts";
import { LIMIT_LABELS, limitValueText, MODE_TEXT } from "./pricing.ts";
import { codeText, COMMON_ERRORS, priceText, STATE_LABELS, STATE_PILLS, versionTitle } from "./ops-catalogue.ts";
import { countText, utcDateTime } from "./ops-format.ts";

export const PLANS_PATH = "/ops/plans";

export const PLAN_NOTICES = {
  plan_created: "The plan was created as a draft, version 1. Set its limits on the Limits tab, then publish it here.",
  draft_created: "A new draft version was made from the published one. The published version is unchanged, and workspaces on it keep it.",
  draft_saved: "The draft was saved.",
  plan_published: "The version is published and can no longer be changed. Editing it makes a new draft version. It can now be assigned to workspaces.",
  plan_retired: "The version is retired. Workspaces on it keep it until you assign them another plan.",
  plans_reordered: "The display order was saved. /pricing lists the plans in this order.",
} as const;
export type PlanNotice = keyof typeof PLAN_NOTICES;

export const PLAN_ERRORS = {
  ...COMMON_ERRORS,
  bad_code: "The code must start with a lower-case letter and have 2 to 32 lower-case letters, digits or underscores.",
  bad_name: `The name must be 1 to ${NAME_MAX.plan} characters on one line.`,
  bad_description: `The description must be at most ${DESCRIPTION_MAX.plan} characters on one line.`,
  bad_price: "Prices are whole rupees excluding GST: digits only, with no commas, paise or sign. Leave a price blank for no price.",
  bad_features: `List at most ${PLAN_MAX_FEATURES} features, one per line, each at most ${PLAN_FEATURE_MAX_CHARS} characters.`,
  duplicate: "A plan with this code exists already, so no plan was made. Choose another code.",
  draft_exists: "This plan has a draft version already, so no new one was made. Edit that draft instead.",
  not_draft: "Only a draft can be edited or published. To change a published version, edit it as a new draft version.",
  retired: "This version is retired already, so nothing was changed.",
  no_plan: "That plan version no longer exists, so nothing was changed.",
  at_end: "The plan is already at that end of the list, so the order was not changed.",
} as const;
export type PlanError = keyof typeof PLAN_ERRORS;

export const planNoticeText = (code: string | undefined): string | null => codeText(PLAN_NOTICES, code);
export const planErrorText = (code: string | undefined): string | null => codeText(PLAN_ERRORS, code);

export interface PlanLimitView {
  key: string;
  label: string;
  value: string;
  mode: string;
}

/** The current values of a draft's edit form, as text for the inputs. */
export interface PlanFormValues {
  name: string;
  description: string;
  monthly: string;
  yearly: string;
  features: string;
}

export interface PlanVersionView {
  id: string;
  code: string;
  version: number;
  title: string;
  state: PlanState;
  stateLabel: string;
  pill: string;
  description: string;
  monthly: string;
  yearly: string;
  features: string[];
  limits: PlanLimitView[];
  /** Says that a key not listed is not limited, or that no key is limited yet. */
  limitsNote: string;
  inUse: string;
  created: string;
  canEdit: boolean;
  canNewVersion: boolean;
  canPublish: boolean;
  canRetire: boolean;
  form: PlanFormValues;
}

export interface PlanGroupView {
  code: string;
  /** The newest version's name. */
  name: string;
  versions: PlanVersionView[];
  first: boolean;
  last: boolean;
}

export interface PlansView {
  groups: PlanGroupView[];
  sentence: string;
  empty: string | null;
  notice: string | null;
  error: string | null;
}

/** The codes in display order: the order plans() returns them in, each once. */
export function codesInOrder(plans: readonly Pick<OpsPlanVersion, "code" | "displayOrder">[]): string[] {
  const first = new Map<string, number>();
  for (const p of plans) first.set(p.code, Math.min(first.get(p.code) ?? Number.POSITIVE_INFINITY, p.displayOrder));
  return [...first.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([c]) => c);
}

/** The codes after moving `code` one place up or down; null when it is not listed or already at that end. */
export function movedOrder(codes: readonly string[], code: string, direction: "up" | "down"): string[] | null {
  const i = codes.indexOf(code);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= codes.length) return null;
  const out = [...codes];
  [out[i], out[j]] = [out[j] as string, out[i] as string];
  return out;
}

const workspacesWord = (n: number): string => (n === 1 ? "1 workspace" : `${countText(n)} workspaces`);

function versionView(p: OpsPlanVersion, inUse: number, codeHasDraft: boolean): PlanVersionView {
  const limits = LIMIT_KEYS.flatMap((key) => {
    const l = p.limits[key];
    return l ? [{ key, label: LIMIT_LABELS[key].label, value: limitValueText(key, l.value), mode: MODE_TEXT[l.mode] }] : [];
  });
  return {
    id: p.id,
    code: p.code,
    version: p.version,
    title: versionTitle(p),
    state: p.state,
    stateLabel: STATE_LABELS[p.state],
    pill: STATE_PILLS[p.state],
    description: p.description,
    monthly: priceText(p.priceMonthlyInr, "a month"),
    yearly: priceText(p.priceYearlyInr, "a year"),
    features: p.features,
    limits,
    limitsNote:
      limits.length === 0
        ? "No limit is set yet, so a workspace on this version is limited by nothing except the daily AI budget of the site."
        : limits.length < LIMIT_KEYS.length
          ? "A key not listed is not limited."
          : "Every key has a limit.",
    inUse: inUse === 0 ? "No workspace is on this version." : `${workspacesWord(inUse)} on this version.`,
    created: utcDateTime(p.createdAt),
    canEdit: p.state === "draft",
    canNewVersion: p.state === "published" && !codeHasDraft,
    canPublish: p.state === "draft",
    canRetire: p.state !== "retired",
    form: {
      name: p.name,
      description: p.description,
      monthly: p.priceMonthlyInr === null ? "" : String(p.priceMonthlyInr),
      yearly: p.priceYearlyInr === null ? "" : String(p.priceYearlyInr),
      features: p.features.join("\n"),
    },
  };
}

export function plansView(
  plans: readonly OpsPlanVersion[],
  summary: readonly Pick<OpsWorkspaceSummary, "planCode" | "planVersion">[],
  query: { notice?: string; error?: string },
): PlansView {
  const inUse = new Map<string, number>();
  for (const w of summary) if (w.planCode !== null && w.planVersion !== null) inUse.set(`${w.planCode}:${w.planVersion}`, (inUse.get(`${w.planCode}:${w.planVersion}`) ?? 0) + 1);
  const codes = codesInOrder(plans);
  const groups = codes.map((code, i): PlanGroupView => {
    const versions = plans.filter((p) => p.code === code).sort((a, b) => b.version - a.version);
    const hasDraft = versions.some((v) => v.state === "draft");
    return {
      code,
      name: versions[0]?.name ?? code,
      versions: versions.map((v) => versionView(v, inUse.get(`${v.code}:${v.version}`) ?? 0, hasDraft)),
      first: i === 0,
      last: i === codes.length - 1,
    };
  });
  const published = new Set(plans.filter((p) => p.state === "published").map((p) => p.code)).size;
  return {
    groups,
    sentence:
      codes.length === 0
        ? "There are no plans yet."
        : `${codes.length === 1 ? "1 plan" : `${countText(codes.length)} plans`}, of which ${published === 1 ? "1 has" : `${countText(published)} have`} a published version. Prices are whole rupees excluding GST.`,
    empty: codes.length === 0 ? "There are no plans yet. Create the first one below." : null,
    notice: planNoticeText(query.notice),
    error: planErrorText(query.error),
  };
}
