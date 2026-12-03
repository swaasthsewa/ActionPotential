// The owner's CSV exports (CR-02 W2-H3; CR2-R28.1, CR2-P10): people, the pipeline and a campaign audience. Pure tables and
// the export flow; the reads are src/views/export-store.ts and the writer src/views/export-csv.ts.
// Owner only. Each export is one workspace transaction: the read, then one audit row with the kind and the row count only.
// Withdrawn and erased people (docs: Z0 records this in docs/decisions.md):
//   * erased: listed as "Erased person" with the status Erased and no personal field (name, organisation, phone, email, dates
//     of contact are all empty), so the file still adds up but holds nothing about them;
//   * withdrawn: listed with their name, organisation and deal, and the status "Withdrawn: do not contact"; their phone and email
//     are left out, so the file cannot become a contact list for someone who asked not to be contacted.
import { STAGE_LABELS, type DealStage } from "../modules/pipeline/board.ts";
import type { Audience } from "../modules/consent/contracts.ts";
import { reasonWords, type CampaignAudienceSpec, type MemberReason } from "../modules/campaigns/index.ts";
import { formatInr } from "./money.ts";
import { toCsv, type Cell } from "./export-csv.ts";

export const EXPORT_KINDS = ["people", "pipeline", "audience"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];
export const isExportKind = (v: unknown): v is ExportKind => typeof v === "string" && (EXPORT_KINDS as readonly string[]).includes(v);

export type PersonStatus = "active" | "withdrawn" | "erased";

export const ERASED_NAME = "Erased person";
export const STATUS_WORDS: Record<PersonStatus, string> = { active: "Active", withdrawn: "Withdrawn: do not contact", erased: "Erased" };

export interface PeopleExportRow {
  id: string;
  name: string;
  status: PersonStatus;
  organisation: string | null;
  phone: string | null;
  email: string | null;
  stage: DealStage | null;
  lastInteractionAt: string | null;
  createdAt: string;
}

export interface PipelineExportRow {
  id: string;
  personName: string;
  personStatus: PersonStatus;
  organisation: string | null;
  stage: DealStage;
  valueMinor: number | null;
  currency: string | null;
  closedValueMinor: number | null;
  /** A price fact with a quote states this amount (the Today rule). */
  quoted: boolean;
  lastActivityAt: string | null;
}

export interface AudienceExportRow {
  name: string;
  status: PersonStatus;
  eligible: boolean;
  reason: MemberReason | null;
}

export interface CsvTable {
  header: string[];
  rows: Cell[][];
}

/** A calendar day in India time, "2026-03-12"; empty for no date. */
export function dayText(isoText: string | null): string {
  if (!isoText) return "";
  const d = new Date(isoText);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

const stageWords = (s: DealStage | null): string => (s ? STAGE_LABELS[s] : "No deal");

/** "₹88,000"; another currency as its code and amount; empty when there is no value. */
export function valueWords(minor: number | null, currency: string | null): string {
  if (minor === null || !Number.isSafeInteger(minor)) return "";
  if (currency === null || currency === "INR") return formatInr(minor);
  return `${currency} ${(minor / 100).toFixed(2)}`;
}

export const PEOPLE_HEADER = ["Name", "Organisation", "Phone", "Email", "Status", "Deal stage", "Last message", "Added on"];

export function peopleTable(rows: readonly PeopleExportRow[]): CsvTable {
  return {
    header: PEOPLE_HEADER,
    rows: rows.map((r) => {
      if (r.status === "erased") return [ERASED_NAME, "", "", "", STATUS_WORDS.erased, "", "", ""];
      const contact = r.status === "active";
      return [r.name, r.organisation ?? "", contact ? (r.phone ?? "") : "", contact ? (r.email ?? "") : "", STATUS_WORDS[r.status], stageWords(r.stage), dayText(r.lastInteractionAt), dayText(r.createdAt)];
    }),
  };
}

export const PIPELINE_HEADER = ["Person", "Organisation", "Stage", "Deal value", "Value stated in a quote", "Won value", "Last activity", "Person status"];

export function pipelineTable(rows: readonly PipelineExportRow[]): CsvTable {
  return {
    header: PIPELINE_HEADER,
    rows: rows.map((r) => {
      const erased = r.personStatus === "erased";
      return [
        erased ? ERASED_NAME : r.personName,
        erased ? "" : (r.organisation ?? ""),
        STAGE_LABELS[r.stage],
        valueWords(r.valueMinor, r.currency),
        r.valueMinor === null ? "" : r.quoted ? "yes" : "no",
        r.stage === "won" ? valueWords(r.closedValueMinor, r.currency) : "",
        dayText(r.lastActivityAt),
        STATUS_WORDS[r.personStatus],
      ];
    }),
  };
}

export const AUDIENCE_HEADER = ["Name", "Status", "Eligible", "Why not"];

export function audienceTable(rows: readonly AudienceExportRow[], spec: Pick<CampaignAudienceSpec, "purpose" | "channel">): CsvTable {
  return {
    header: AUDIENCE_HEADER,
    rows: rows.map((r) => [r.status === "erased" ? ERASED_NAME : r.name, STATUS_WORDS[r.status], r.eligible ? "yes" : "no", r.reason ? reasonWords(r.reason, spec.purpose, spec.channel) : ""]),
  };
}

/** The audience's people with their names: eligible first, then excluded, each in the audience's order. */
export function audienceRows(a: Audience, names: ReadonlyMap<string, { name: string; status: PersonStatus }>): AudienceExportRow[] {
  return [
    ...a.eligible.map((p) => ({ name: names.get(p.id)?.name ?? p.name, status: names.get(p.id)?.status ?? "active", eligible: true, reason: null })),
    ...a.excluded.map((x) => ({ name: names.get(x.personId)?.name ?? "", status: names.get(x.personId)?.status ?? "active", eligible: false, reason: x.reason })),
  ];
}

/** "people-2026-03-12.csv". */
export const exportFilename = (kind: ExportKind, day: string): string => `${kind}-${day}.csv`;

export interface CsvFile {
  filename: string;
  body: string;
  rows: number;
}

export function csvFile(kind: ExportKind, table: CsvTable, day: string): CsvFile {
  return { filename: exportFilename(kind, day), body: toCsv(table.header, table.rows), rows: table.rows.length };
}

/** The response headers of a CSV download: an attachment, never cached, never sniffed. */
export function csvHeaders(filename: string): Record<string, string> {
  return {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
}

// ─── The export flow ───

export interface ExportDeps {
  /** One workspace transaction around the read and the audit row. */
  inTransaction<T>(workspaceId: string, fn: () => Promise<T>): Promise<T>;
  people(workspaceId: string): Promise<PeopleExportRow[]>;
  pipeline(workspaceId: string): Promise<PipelineExportRow[]>;
  /** The audience of the spec, counted now, with each person's name and status. */
  audience(workspaceId: string, spec: CampaignAudienceSpec): Promise<AudienceExportRow[]>;
  audit(workspaceId: string, actor: string, kind: ExportKind, rows: number): Promise<void>;
  /** Today in the workspace, "2026-03-12". */
  today(workspaceId: string): Promise<string>;
}

export type ExportRequest = { kind: "people" } | { kind: "pipeline" } | { kind: "audience"; spec: CampaignAudienceSpec };

export type ExportResult = { ok: true; file: CsvFile } | { ok: false; code: "owner_only" };

export async function runExport(deps: ExportDeps, session: { workspaceId: string; memberId: string; role: string }, req: ExportRequest): Promise<ExportResult> {
  // CR2-R28.1: owner only, before anything is read.
  if (session.role !== "owner") return { ok: false, code: "owner_only" };
  const ws = session.workspaceId;
  return deps.inTransaction(ws, async () => {
    const table =
      req.kind === "people" ? peopleTable(await deps.people(ws)) : req.kind === "pipeline" ? pipelineTable(await deps.pipeline(ws)) : audienceTable(await deps.audience(ws, req.spec), req.spec);
    const file = csvFile(req.kind, table, await deps.today(ws));
    await deps.audit(ws, session.memberId, req.kind, file.rows);
    return { ok: true, file } as const;
  });
}
