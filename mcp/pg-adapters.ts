// Postgres adapters for the MCP_Server ports (task 26.2, AC-R19.2, AC-R19.4, AC-R19.9). UNVERIFIED: written without a database;
// tests/unit/pg-mcp-adapters.test.ts runs them when AP_TEST_DATABASE_URL is set.
//
// The scope binder resolves nothing itself: `mcp/server.ts` checks the MCP_Key first (resolve_public_token, kind 'mcp_key', on the
// autocommitting `lookup` client), then calls `scope(workspaceId, fn)`. Every port below is built on one createPgTx client, and
// `scope` runs `fn` inside one runner transaction, so every query of one tool call shares one connection, one transaction and
// app.workspace_id (forced RLS, role ap_app). The stores are the ones the UI pages use (src/views/*-store.ts, the consent ledger
// store, the Consent_Gate, the DraftService). Read and draft rights only: the DraftService is narrowed to `create`, the consent
// store has no lock (so no ledger append), the person directory cannot change a status and the key store cannot make a key.
import { createPgTx, type PgPool } from "../src/platform/tenancy/pg-tx.ts";
import { withWorkspace, type TxClient } from "../src/platform/tenancy/index.ts";
import { now, systemNow, type WorkspaceContext } from "../src/platform/clock/index.ts";
import { planLimits } from "../src/platform/limits/pg-store.ts";
import { createMinuteLimiter } from "../src/platform/limits/minute-limiter.ts";
import { createKeyService } from "../src/platform/keys/index.ts";
import { newToken } from "../src/platform/security/tokens.ts";
import type { McpKeyStore } from "../src/modules/mcp-key/index.ts";
import { createPgMcpKeyStore } from "../src/modules/mcp-key/pg-store.ts";
import { createDraftService, type DraftService, type PersonDirectory } from "../src/modules/drafts/index.ts";
import { createPgDraftStore } from "../src/modules/drafts/pg-store.ts";
import { createPgPersonDirectory } from "../src/modules/identity/pg-store.ts";
import { createConsentGate, type ConsentGate } from "../src/modules/consent/gate/index.ts";
import type { ConsentStore } from "../src/modules/consent/ledger/index.ts";
import { createPgConsentStore } from "../src/modules/consent/ledger/pg-store.ts";
import { createLedgerVerifier } from "../src/modules/consent/verifier/index.ts";
import { MAX_HITS, MAX_QUERY_CHARS, type PersonHit, type PersonStatus } from "../src/modules/people/search.ts";
import { LISTED_PERSON_SQL } from "../src/modules/identity/pg-store.ts";
import { loadWorkspaceContext } from "../src/modules/scheduler-jobs/pg-store.ts";
import { createPgTodayStore } from "../src/views/today-store.ts";
import { loadPersonDetail } from "../src/views/people-store.ts";
import { createPgImportsReader } from "../src/views/imports-store.ts";
import { importRowView } from "../src/views/imports.ts";
import { loadRevivalData } from "../src/views/revival-store.ts";
import { revivalRows } from "../src/views/revival.ts";
import { issueReceiptToken, loadBusiness } from "../src/views/public-store.ts";
import type { ImportStatusStore, McpDeps, McpScope, NoBasisStore, PeopleFinder, RecentEventsStore, RevivalCandidateSource, TimelineStore } from "./server.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

export const READ_ONLY_MESSAGE = "The MCP server has read and draft rights only";
const refuse = (): Promise<never> => Promise.reject(new Error(READ_ONLY_MESSAGE));

/** At most this many findings are returned for one import. */
export const MCP_FINDINGS_LIMIT = 50;
const MAX_FINDING_CHARS = 300;

export interface McpPgOptions {
  /** Autocommitting client (the pool's own `query`), never inside a workspace: the key lookup is how the workspace is found. */
  lookup: Pick<TxClient, "query">;
  /** The ap_app pool; createPgTx takes one connection per tool call. */
  pool: PgPool;
  /** CONSENT_MASTER_KEY, to derive the Workspace's public keys for the Ledger_Verifier. */
  masterKey: string;
  /** APP_BASE_URL, for the receipt link in each Draft's footer. */
  appBaseUrl: string;
  /** Process-wide SANDBOX_MODE. A Workspace whose own `sandbox` column is true is in Sandbox_Mode either way. */
  sandboxMode: boolean;
}

// ---------- read-and-draft narrowing ----------

/** The key store without `replace`: the MCP_Server finds a key's Workspace (or learns it was revoked) and never makes a key. */
export function lookupOnlyKeys(store: McpKeyStore): McpKeyStore {
  const revoked = store.revoked?.bind(store);
  return { resolve: (hash) => store.resolve(hash), ...(revoked ? { revoked: (hash: Buffer) => revoked(hash) } : {}), replace: refuse };
}

/** Reads only. `withLock` is the only way to append to the Consent_Ledger, so it is refused. */
export function readOnlyConsent(store: ConsentStore): ConsentStore {
  return {
    withLock: refuse,
    allEvents: (ws) => store.allEvents(ws),
    allReceipts: (ws) => store.allReceipts(ws),
    receiptsForPerson: (ws, p) => store.receiptsForPerson(ws, p),
    eventsForReceipts: (ws, ids) => store.eventsForReceipts(ws, ids),
    isMinor: (ws, p) => store.isMinor(ws, p),
  };
}

/** Reads contact details; never changes a Person's status (withdraw and erase are clicks in the App). */
export function readOnlyDirectory(dir: PersonDirectory): PersonDirectory {
  return { get: (ws, id) => dir.get(ws, id), setStatus: refuse };
}

/** Creates Drafts through the Consent_Gate; approve, hand over, edit and skip are refused (AC-R19.2, AC-R19.8). */
export function draftOnly(service: DraftService): DraftService {
  return { create: (input, ctx) => service.create(input, ctx), approve: refuse, handOver: refuse, edit: refuse, skip: refuse };
}

export const NOT_SAVED_NOTE = "No draft was saved, because this person has no consent record to link to. Record their consent in the App first.";

/**
 * A Person with no Consent_Receipt at all has no Basis, so the gate refuses, and the footer has no receipt to link to (the
 * DraftService would throw). The answer is then `blocked` with the gate's reason and an empty id, and nothing is stored: a stored
 * Draft would keep a footer with no working link if consent arrived later.
 */
export function withNoReceiptAnswer(service: DraftService, deps: { consent: ConsentStore; directory: PersonDirectory; gate: ConsentGate; system?: () => Date }): DraftService {
  return {
    ...service,
    async create(input, ctx) {
      if ((await deps.consent.receiptsForPerson(ctx.workspaceId, input.personId)).length > 0) return service.create(input, ctx);
      if (!(await deps.directory.get(ctx.workspaceId, input.personId))) throw new Error("person not found");
      const d = await deps.gate.allow({ personId: input.personId, purpose: input.purpose, channel: input.channel }, ctx);
      if (d.allowed) return service.create(input, ctx);
      return {
        id: "",
        workspaceId: ctx.workspaceId,
        personId: input.personId,
        channel: input.channel,
        purpose: input.purpose,
        body: input.body,
        subject: input.channel === "email" ? (input.subject ?? null) : null,
        evidenceRefs: [],
        status: "blocked",
        blockedReason: `${d.reason || "There is no consent record for this person"}. ${NOT_SAVED_NOTE}`,
        approvedBy: null,
        handedOverAt: null,
        createdAt: now(ctx, deps.system).toISOString(),
        simulated: input.simulated === true,
      };
    },
  };
}

// ---------- ports the UI has no store for yet ----------

const textList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/**
 * SQL fold for matching (alias-free): NFKD, combining accents of the Latin, Greek and Cyrillic ranges removed, lower case, runs
 * of white space as one space, trimmed. The same expression is applied to the query and to each field, so both sides fold alike.
 */
export const foldSql = (x: string): string =>
  `lower(btrim(regexp_replace(regexp_replace(normalize(${x}, NFKD), '[\\u0300-\\u036f\\u1ab0-\\u1aff\\u1dc0-\\u1dff\\u20d0-\\u20ff\\ufe20-\\ufe2f]', '', 'g'), '\\s+', ' ', 'g')))`;

/** The Events a person was met at (a booth Capture linked to them, or a visitor-form receipt whose evidence_ref is `event:<id>;...`), newest first. */
const PERSON_EVENTS_SQL =
  "ARRAY(SELECT e.name FROM events e WHERE e.workspace_id = p.workspace_id AND (" +
  "EXISTS (SELECT 1 FROM captures c WHERE c.workspace_id = p.workspace_id AND c.person_id = p.id AND c.event_id = e.id) OR " +
  "EXISTS (SELECT 1 FROM consent_receipts r WHERE r.workspace_id = p.workspace_id AND r.person_id = p.id AND r.evidence_ref LIKE ('event:' || e.id::text || '%'))" +
  ") ORDER BY e.ends_on DESC NULLS LAST, e.name)";
/** The person's Capture tags (hot, warm, cold). */
const PERSON_TAGS_SQL = "ARRAY(SELECT DISTINCT c.tag FROM captures c WHERE c.workspace_id = p.workspace_id AND c.person_id = p.id AND c.tag IS NOT NULL ORDER BY c.tag)";

/**
 * People search in SQL (CR2-R39.1, CR-M01): only the people the web lists (LISTED_PERSON_SQL: a person merged away or named only
 * in someone else's message is left out), matched on the folded name, organisation, Event names and tags, newest first, at most
 * MAX_HITS. Matching happens before the limit, so an older person is found as well as a new one. A withdrawn or erased person
 * comes back as the status alone (AC-R9.5, AC-R19.5).
 */
export function createPgPeopleFinder(client: TxClient): PeopleFinder {
  return {
    search: (ws, query) =>
      withWorkspace(client, ws, async (tx) => {
        const rows = rowsOf(
          await tx.query(
            "SELECT s.*, m.* FROM (SELECT p.id, p.status, p.display_name, o.name AS org, p.created_at, " +
              `${PERSON_EVENTS_SQL} AS events, ${PERSON_TAGS_SQL} AS tags, q.q ` +
              "FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id " +
              `CROSS JOIN (SELECT ${foldSql("$2::text")} AS q) q ` +
              `WHERE p.workspace_id = $1::uuid AND ${LISTED_PERSON_SQL}) s, ` +
              `LATERAL (SELECT strpos(${foldSql("s.display_name")}, s.q) > 0 AS m_name, ` +
              `s.org IS NOT NULL AND strpos(${foldSql("s.org")}, s.q) > 0 AS m_org, ` +
              `EXISTS (SELECT 1 FROM unnest(s.events) n WHERE strpos(${foldSql("n")}, s.q) > 0) AS m_event, ` +
              `EXISTS (SELECT 1 FROM unnest(s.tags) t WHERE strpos(${foldSql("t")}, s.q) > 0) AS m_tag) m ` +
              "WHERE s.q <> '' AND (m.m_name OR m.m_org OR m.m_event OR m.m_tag) " +
              "ORDER BY s.created_at DESC, s.id DESC LIMIT $3",
            [ws, query.slice(0, MAX_QUERY_CHARS), MAX_HITS],
          ),
        );
        return rows.map((r): PersonHit => {
          const status = String(r.status) as PersonStatus;
          // Withdrawn and erased people return the status alone: no id, name, organisation, Events or tags.
          if (status !== "active") return { status };
          const matched: Array<"name" | "organisation" | "event" | "tag"> = [];
          if (r.m_name === true) matched.push("name");
          if (r.m_org === true) matched.push("organisation");
          if (r.m_event === true) matched.push("event");
          if (r.m_tag === true) matched.push("tag");
          return { status: "active", personId: String(r.id), name: String(r.display_name ?? ""), organisation: r.org == null ? null : String(r.org), events: textList(r.events), tags: textList(r.tags), matched };
        });
      }),
  };
}

/**
 * A grant in force for a purpose, as the Consent_Gate decides it (src/modules/consent/gate): a `granted` event on a receipt of
 * the person, with no `withdrawn` event of the same purpose after it, no erasure of the person, and for a minor only a
 * guardian's receipt. Alias `p` for people.
 */
const GRANT_IN_FORCE_SQL =
  "EXISTS (SELECT 1 FROM consent_receipts r JOIN consent_events g ON g.workspace_id = r.workspace_id AND g.receipt_id = r.id AND g.kind = 'granted' " +
  "WHERE r.workspace_id = p.workspace_id AND r.person_id = p.id AND (NOT p.minor_flag OR r.method = 'guardian_link') " +
  "AND NOT EXISTS (SELECT 1 FROM consent_receipts r2 JOIN consent_events w ON w.workspace_id = r2.workspace_id AND w.receipt_id = r2.id AND w.kind = 'withdrawn' " +
  "WHERE r2.workspace_id = r.workspace_id AND r2.person_id = r.person_id AND r2.purpose = r.purpose AND w.seq > g.seq) " +
  "AND NOT EXISTS (SELECT 1 FROM consent_receipts r3 JOIN consent_events x ON x.workspace_id = r3.workspace_id AND x.receipt_id = r3.id AND x.kind = 'erased' " +
  "WHERE r3.workspace_id = r.workspace_id AND r3.person_id = r.person_id))";

/**
 * The "people without a basis" list (CR2-R39.1, CR-M02): active, listed people with no grant in force for any purpose, whether
 * or not they have a tag or an Event. Newest first, at most `limit`, with the total. Reads only.
 */
export function createPgNoBasisStore(client: TxClient): NoBasisStore {
  return {
    list: (ws, limit) =>
      withWorkspace(client, ws, async (tx) => {
        const rows = rowsOf(
          await tx.query(
            "SELECT p.id, p.display_name, o.name AS org, " +
              `${PERSON_EVENTS_SQL} AS events, ` +
              "EXISTS (SELECT 1 FROM consent_receipts r WHERE r.workspace_id = p.workspace_id AND r.person_id = p.id) AS has_receipt, " +
              "count(*) OVER () AS total " +
              "FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id " +
              `WHERE p.workspace_id = $1::uuid AND p.status = 'active' AND ${LISTED_PERSON_SQL} AND NOT ${GRANT_IN_FORCE_SQL} ` +
              "ORDER BY p.created_at DESC, p.id DESC LIMIT $2",
            [ws, limit],
          ),
        );
        return {
          total: rows.length === 0 ? 0 : Number(rows[0]!.total),
          people: rows.map((r) => ({
            personId: String(r.id),
            name: String(r.display_name ?? ""),
            organisation: r.org == null ? null : String(r.org),
            events: textList(r.events),
            reason: r.has_receipt === true ? ("none_in_force" as const) : ("no_record" as const),
          })),
        };
      }),
  };
}

const isoDate = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/**
 * The workspace's recent and coming Events for `today` (CR2-R39.1, CR-M02): every Event whose last day (ends_on, else starts_on,
 * else the day it was made) is no more than `days` before `today`, latest first, at most `limit`.
 */
export function createPgRecentEventsStore(client: TxClient): RecentEventsStore {
  return {
    recent: (ws, today, days, limit) =>
      withWorkspace(client, ws, async (tx) =>
        rowsOf(
          await tx.query(
            "SELECT e.id, e.name, e.starts_on, e.ends_on FROM events e " +
              "WHERE e.workspace_id = $1::uuid AND coalesce(e.ends_on, e.starts_on, e.created_at::date) >= ($2::date - $3::int) " +
              "ORDER BY coalesce(e.ends_on, e.starts_on, e.created_at::date) DESC, e.name, e.id LIMIT $4",
            [ws, today, days, limit],
          ),
        ).map((r) => ({ eventId: String(r.id), name: String(r.name), startsOn: isoDate(r.starts_on), endsOn: isoDate(r.ends_on) })),
      ),
  };
}

/** The person page's Timeline (loadPersonDetail), with the source quote as Evidence. Empty for a Person who is not active. */
export function createPgTimelineStore(client: TxClient): TimelineStore {
  return {
    async entries(ws, personId) {
      const d = await loadPersonDetail(client, ws, personId);
      return d.timeline.map((t) => ({
        at: t.occurredAt,
        source: t.sourceKind ?? t.channel,
        summary: t.summary ?? "",
        evidence: t.quote,
      }));
    },
  };
}

const clip = (s: string): string => (s.length > MAX_FINDING_CHARS ? `${s.slice(0, MAX_FINDING_CHARS)}...` : s);

/**
 * One import (or the newest) as the Imports page shows it (importRowView), with its extracted Facts as findings. Facts about a
 * Person who is not active are left out, so the tool cannot read around the withdrawn rule. Findings come from the AI Gateway,
 * so in Sandbox_Mode (where Simulators serve every AI call) they are marked simulated.
 */
export function createPgImportStatusStore(client: TxClient, sandbox: boolean): ImportStatusStore {
  const reader = createPgImportsReader(client);
  return {
    async status(ws, importId) {
      const rec = importId === null ? ((await reader.list(ws))[0] ?? null) : await reader.get(ws, importId);
      if (!rec) return null;
      const view = importRowView(rec);
      const facts = await withWorkspace(client, ws, async (tx) =>
        rowsOf(
          await tx.query(
            "SELECT f.kind, f.value, f.quote FROM facts f WHERE f.workspace_id = $1::uuid AND f.import_ref = $2 AND (f.person_id IS NULL OR EXISTS " +
              "(SELECT 1 FROM people p WHERE p.id = f.person_id AND p.workspace_id = f.workspace_id AND p.status = 'active')) ORDER BY f.ord LIMIT $3",
            [ws, rec.id, MCP_FINDINGS_LIMIT],
          ),
        ),
      );
      const findings = facts.map((f) => {
        const value = typeof f.value === "string" ? f.value : JSON.stringify(f.value);
        const quote = f.quote == null || f.quote === "" ? "" : ` (quote: "${String(f.quote)}")`;
        return clip(`${String(f.kind)}: ${value}${quote}`);
      });
      return {
        importId: rec.id,
        source: view.sourceLabel,
        state: `${view.statusWord}. ${view.reason}`,
        processed: view.counts.processed ?? 0,
        total: view.counts.total ?? 0,
        findings: [...view.errors.map((e) => clip(`Problem: ${e}`)), ...findings],
        simulated: sandbox && findings.length > 0,
      };
    },
  };
}

/**
 * The Revival page's candidates (revivalRows over loadRevivalData): stalled, scored with the shared score(), zero scores left out.
 * A candidate whose Person is not active (no name loaded) is dropped. The stall reason is an AI reading, so it is marked
 * simulated in Sandbox_Mode.
 */
export function createPgRevivalCandidateSource(client: TxClient, sandbox: boolean): RevivalCandidateSource {
  return {
    async candidates(ctx) {
      const data = await loadRevivalData(client, ctx.workspaceId);
      return revivalRows(data)
        .filter((r) => Object.hasOwn(data.names, r.personId))
        .map((r) => ({ personId: r.personId, name: r.name, score: r.score, reason: r.stallReason, evidence: r.evidence.length ? r.evidence.join(" | ") : null, simulated: sandbox }));
    },
  };
}

async function workspaceSandbox(client: TxClient, ws: string): Promise<boolean> {
  return withWorkspace(client, ws, async (tx) => rowsOf(await tx.query("SELECT sandbox FROM workspaces WHERE id = $1::uuid", [ws]))[0]?.sandbox === true);
}

// ---------- the scope binder ----------

/** Builds every port for one Workspace on `client` (a createPgTx client, so they all join the call's transaction). */
export async function buildMcpScope(client: TxClient, ws: string, opts: Pick<McpPgOptions, "masterKey" | "appBaseUrl" | "sandboxMode">): Promise<McpScope> {
  const ctx: WorkspaceContext = await loadWorkspaceContext(client, ws);
  const sandbox = opts.sandboxMode || (await workspaceSandbox(client, ws));
  const consent = readOnlyConsent(createPgConsentStore(client));
  const directory = readOnlyDirectory(createPgPersonDirectory(client));
  const gate = createConsentGate({ store: consent });
  // The same DraftService the Web process builds (webDraftService in src/web-data.ts), narrowed to `create`.
  const service = createDraftService({
    // The audit rows of Drafts made through the MCP_Server name it; approve and the other steps stay clicks in the App.
    actor: "mcp",
    gate,
    store: createPgDraftStore(client),
    people: directory,
    consent,
    senderIdentity: async (c) => (await loadBusiness(client, c.workspaceId))?.name ?? "Our team",
    receiptLink: async (c, personId) => {
      const receipts = await consent.receiptsForPerson(c.workspaceId, personId);
      const last = receipts[receipts.length - 1];
      if (!last) throw new Error("no receipt for this person");
      const t = newToken();
      await issueReceiptToken(client, c.workspaceId, last.id, t.hash);
      return `${opts.appBaseUrl.replace(/\/+$/, "")}/c/r/${t.token}`;
    },
  });
  const drafts = draftOnly(withNoReceiptAnswer(service, { consent, directory, gate }));
  return {
    ctx,
    limits: () => withWorkspace(client, ws, (tx) => planLimits(tx, ws)),
    sandbox,
    today: createPgTodayStore(client),
    events: createPgRecentEventsStore(client),
    people: createPgPeopleFinder(client),
    noBasis: createPgNoBasisStore(client),
    directory,
    timeline: createPgTimelineStore(client),
    imports: createPgImportStatusStore(client, sandbox),
    consent,
    revival: createPgRevivalCandidateSource(client, sandbox),
    drafts,
    verifier: createLedgerVerifier({ store: consent, keys: createKeyService(opts.masterKey) }),
  };
}

/** The MCP_Server's deps over Postgres: the key lookup outside any workspace, and one workspace transaction per tool call. */
/**
 * The MCP_Server's ports on Postgres, with the per-key limiter sized from the plan's mcp_calls_minute (CR1-R56.3). The plan is
 * read in each call's own transaction (scope.limits), one indexed row.
 */
export function createPgMcpDeps(opts: McpPgOptions): McpDeps {
  return {
    keys: lookupOnlyKeys(createPgMcpKeyStore(opts.lookup)),
    scope: createPgMcpScope(opts),
    callLimit: { limiter: createMinuteLimiter(() => systemNow().getTime()), now: systemNow },
  };
}

/**
 * The scope binder alone: one workspace transaction per tool call, with every port of buildMcpScope. createPgMcpDeps pairs it
 * with the key lookup; the Kiro Lab run (src/views/lab-sandbox-store.ts) pairs it with its sandbox's own key, so the same tool
 * code answers in both.
 */
export function createPgMcpScope(opts: Pick<McpPgOptions, "pool" | "masterKey" | "appBaseUrl" | "sandboxMode">): McpDeps["scope"] {
  const tx = createPgTx(opts.pool);
  return (ws, fn) => {
    // A port still running when the tool has settled (a Promise.all sibling of a failed read) must not reach the connection after
    // the ROLLBACK or after it is back in the pool, so the call's client closes as soon as the tool settles.
    let open = true;
    const closed = (): Promise<never> => Promise.reject(new Error(SCOPE_CLOSED_MESSAGE));
    const guarded: TxClient = {
      query: (sql, params) => (open ? tx.client.query(sql, params) : closed()),
      scoped: (w, f) => (open ? tx.client.scoped!(w, () => f(guarded)) : closed()),
    };
    return tx.runner.run(ws, async () => {
      try {
        return await fn(await buildMcpScope(guarded, ws, opts));
      } finally {
        open = false;
      }
    });
  };
}

export const SCOPE_CLOSED_MESSAGE = "this MCP call has ended; its transaction is closed";
