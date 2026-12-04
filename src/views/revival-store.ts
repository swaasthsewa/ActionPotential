// Postgres reader for the Revival page and the Revive action (CR1-R2). Reuses the Scheduler's Opportunity facts.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { createPgOpportunityStore } from "../modules/revival/pg-store.ts";
import { detectStalled } from "../modules/revival/index.ts";
import { createPgRevivalStore } from "../job-deps.ts";
import { loadWorkspaceContext } from "../modules/scheduler-jobs/pg-store.ts";
import { revivalRows, type RevivalData, type ReviveDeps, type ReviveNoticeClock, type ReviveThread } from "./revival.ts";
import { chipsFor, type AutopsyData, type AutopsyDraft, type AutopsyInteraction, type AutopsyPerson, type PersonAutopsyRecords } from "./deal-autopsy.ts";
import type { PromiseRecord, QuoteRecord, SpecRecord, VisitRecord } from "../modules/revival/why-now.ts";
import { rupeeAmountsIn } from "./money.ts";
import { editableText } from "../modules/drafts/index.ts";
import { sourcesOf } from "../modules/drafts/pg-store.ts";
import { createConsentGate, type ConsentGate } from "../modules/consent/gate/index.ts";
import { createPgConsentStore } from "../modules/consent/ledger/pg-store.ts";
import type { Channel } from "../modules/consent/types.ts";
import { now, type WorkspaceContext } from "../platform/clock/index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

export async function loadRevivalData(client: TxClient, workspaceId: string): Promise<RevivalData> {
  const ctx = await loadWorkspaceContext(client, workspaceId);
  const opportunities = await createPgRevivalStore(client).listOpen(workspaceId);
  const stored = await createPgOpportunityStore(client).listOpen(workspaceId);
  const stallReasons: Record<string, string | null> = {};
  const stallSimulated = new Set<string>();
  for (const s of stored) {
    stallReasons[s.id] = s.stallReason;
    if (s.stallReasonSimulated) stallSimulated.add(s.id);
  }
  const ids = [...new Set(opportunities.map((o) => o.personId))];
  const names: Record<string, string> = {};
  // CR1-R37.3 (CR-S07): the status and minor flag of every person with an open deal, so only active adults are candidates.
  const people: NonNullable<RevivalData["people"]> = {};
  if (ids.length > 0) {
    await withWorkspace(client, workspaceId, async (tx) => {
      for (const r of rowsOf(await tx.query("SELECT id, display_name, status, minor_flag FROM people WHERE workspace_id = $1::uuid AND id = ANY($2::uuid[])", [workspaceId, ids]))) {
        const id = String(r.id);
        people[id] = { status: statusOf(r.status), minor: r.minor_flag !== false };
        if (people[id].status === "active") names[id] = String(r.display_name);
      }
    });
  }
  return { opportunities, stallReasons, stallSimulated, names, people, ctx };
}

/**
 * CR2-R31.3 (W5-02): how many deals /revival lists for the workspace at its Clock (demo offset included): the rows of
 * revivalRows, which dealAutopsyPageView turns into the page's cards. Protected people (withdrawn, erased, minors) and zero
 * scores are left out there. Today's "Review revival queue (n)" reads this count, so the two pages cannot drift apart.
 */
export async function countRevivalCandidates(client: TxClient, workspaceId: string, system?: () => Date): Promise<number> {
  return revivalRows(await loadRevivalData(client, workspaceId), system).length;
}

/**
 * CR2-R10.3: the workspace clock the page reads a budget refusal's reset with: now(ctx) with the workspace's clock offset, and
 * its time zone (workspaces.timezone; the page falls back to UTC for an unknown name).
 */
export async function loadReviveNoticeClock(client: TxClient, workspaceId: string, system?: () => Date): Promise<ReviveNoticeClock> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const row = rowsOf(await tx.query("SELECT clock_offset_days, timezone FROM workspaces WHERE id = $1::uuid", [workspaceId]))[0];
    if (!row) throw new Error("workspace not found");
    const offset = Number(row.clock_offset_days);
    return { at: now({ clockOffsetDays: Number.isFinite(offset) ? offset : 0 }, system), timeZone: typeof row.timezone === "string" ? row.timezone : "" };
  });
}

const statusOf = (v: unknown): AutopsyPerson["status"] => (v === "active" || v === "withdrawn" ? v : "erased");

/** Drafts that count as an attempt to reach the person: every Draft except skipped and blocked ones. */
const COUNTED_DRAFT_SQL = "status NOT IN ('skipped', 'blocked')";
const isoOrNull = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

/**
 * AC-R10.5 (ReviveDeps.lastRevivedAt): when the newest Draft for the person was made after `since` (the deal's last interaction),
 * not counting skipped or blocked ones. A Draft made after a deal went quiet is an attempt to revive it.
 */
export async function lastDraftSince(client: TxClient, workspaceId: string, personId: string, since: string): Promise<string | null> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const r = rowsOf(
      await tx.query(
        `SELECT max(created_at) AS at FROM drafts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND created_at > $3::timestamptz AND ${COUNTED_DRAFT_SQL}`,
        [workspaceId, personId, since],
      ),
    )[0];
    return isoOrNull(r?.at);
  });
}

/**
 * CR1-R5.2: the newest counted Draft of each person, in one query. The caller keeps it as the last revival only when it is later
 * than the deal's last interaction (revivedAfter in today.ts), which is the rule lastDraftSince applies in SQL.
 */
export async function lastDraftTimes(client: TxClient, workspaceId: string, personIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (personIds.length === 0) return out;
  await withWorkspace(client, workspaceId, async (tx) => {
    const rows = rowsOf(
      await tx.query(
        `SELECT person_id, max(created_at) AS at FROM drafts WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) AND ${COUNTED_DRAFT_SQL} GROUP BY person_id`,
        [workspaceId, [...personIds]],
      ),
    );
    for (const r of rows) {
      const at = isoOrNull(r.at);
      if (at) out.set(String(r.person_id), at);
    }
  });
  return out;
}

/**
 * CR1-R2: people.minor_flag and the clear_no of the person's newest inbound interaction (the same row the revival store reads).
 * clear_no stays null when there is no inbound interaction or it was not assessed; reviveChecks reads that as a clear no.
 * CR1-R2.3: whether the person's newest Guardian_Request was confirmed (GUARDIAN_STATUS_SQL), for the minor check's reason.
 */
export async function reviveFacts(
  client: TxClient,
  workspaceId: string,
  personId: string,
): Promise<{ minor: boolean; lastInboundClearNo: boolean | null; guardianConfirmed: boolean } | null> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const r = rowsOf(
      await tx.query(
        "SELECT p.minor_flag, (SELECT i.clear_no FROM interactions i WHERE i.person_id = p.id AND i.workspace_id = p.workspace_id AND i.direction = 'inbound' " +
          `ORDER BY i.occurred_at DESC, i.id DESC LIMIT 1) AS last_clear_no, ${GUARDIAN_STATUS_SQL} AS guardian_status FROM people p WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid`,
        [workspaceId, personId],
      ),
    )[0];
    if (!r) return null;
    return { minor: r.minor_flag !== false, lastInboundClearNo: typeof r.last_clear_no === "boolean" ? r.last_clear_no : null, guardianConfirmed: r.guardian_status === "confirmed" };
  });
}

/** The stored status of the person `p`'s newest Guardian_Request (0032), or NULL. A confirmed one does not expire. */
export const GUARDIAN_STATUS_SQL =
  "(SELECT g.status FROM guardian_requests g WHERE g.workspace_id = p.workspace_id AND g.person_id = p.id ORDER BY g.created_at DESC, g.id DESC LIMIT 1)";

/** The Postgres reads of ReviveDeps (CR1-R2, CR1-R36.3, CR1-R36.4). The Web process adds the engine, the gate and the context (src/web-data.ts). */
export function createPgReviveReads(client: TxClient): Pick<ReviveDeps, "loadOpportunity" | "stallReason" | "personFacts" | "lastRevivedAt" | "whyNow" | "thread"> {
  const revival = createPgRevivalStore(client);
  const opps = createPgOpportunityStore(client);
  return {
    loadOpportunity: async (ws, id) => (await revival.listOpen(ws)).find((o) => o.id === id) ?? null,
    stallReason: async (ws, id) => (await opps.listOpen(ws)).find((o) => o.id === id)?.stallReason ?? null,
    personFacts: (ws, personId) => reviveFacts(client, ws, personId),
    lastRevivedAt: (ws, personId, since) => lastDraftSince(client, ws, personId, since),
    whyNow: async (ws, opportunity, at) => {
      const ev = await withWorkspace(client, ws, (tx) => loadEvidence(tx, ws, [opportunity.personId]));
      return chipsFor(ev.get(opportunity.personId)?.whyNow ?? NO_WHY_NOW, opportunity, at);
    },
    thread: async (ws, personId) => (await withWorkspace(client, ws, (tx) => loadThreads(tx, ws, [personId]))).get(personId) ?? null,
  };
}

// ---- The Deal_Autopsy reads (CR-01 tasks 28.1 to 28.4) ----

type Tx = Parameters<Parameters<typeof withWorkspace>[2]>[0];
const MAX_INTERACTIONS = 5000;
const MAX_FACTS = 2000;
const WHY_NOW_KINDS = ["price", "need", "promise_due"];
const NO_WHY_NOW: PersonAutopsyRecords["whyNow"] = { promises: [], quotes: [], specs: [], visits: [] };
const text = (v: unknown): string => (v == null ? "" : String(v));
const isoOf = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const listOf = <K, V>(m: Map<K, V[]>, k: K): V[] => {
  let l = m.get(k);
  if (!l) m.set(k, (l = []));
  return l;
};

/** The people's interactions, oldest first, mentions left out (the seismograph, the quote chip, the Audit lens dates). */
async function loadInteractions(tx: Tx, ws: string, ids: readonly string[]): Promise<Map<string, AutopsyInteraction[]>> {
  const out = new Map<string, AutopsyInteraction[]>();
  const rows = rowsOf(
    await tx.query(
      "SELECT id, person_id, occurred_at, direction, channel, summary FROM interactions WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) " +
        "AND direction <> 'mention' ORDER BY person_id, occurred_at, id LIMIT $3::int",
      [ws, [...ids], MAX_INTERACTIONS],
    ),
  );
  for (const r of rows) {
    const at = isoOf(r.occurred_at);
    if (!at) continue;
    listOf(out, String(r.person_id)).push({ id: String(r.id), at, direction: text(r.direction), channel: text(r.channel), summary: r.summary == null ? null : String(r.summary) });
  }
  return out;
}

/**
 * Price, need and promise_due facts of the people, each with the interaction that holds it. A fact belongs to a person by its
 * person_id, or through a source item one of their interactions came from (the PRICE_EVIDENCE_SQL rule of Today). Accepted
 * facts only: not rejected, and confirmed or of high or medium confidence (promise_due rows carry no confidence).
 */
async function loadWhyNowFacts(tx: Tx, ws: string, ids: readonly string[]): Promise<Row[]> {
  return rowsOf(
    await tx.query(
      "SELECT f.id, f.kind, f.value #>> '{}' AS value, f.quote, f.simulated, f.person_id AS own_person, i.id AS interaction_id, i.person_id AS i_person, i.occurred_at, i.summary " +
        "FROM facts f LEFT JOIN interactions i ON i.workspace_id = f.workspace_id AND i.person_id = ANY($2::uuid[]) AND i.source_item_id IS NOT NULL " +
        "AND f.source_ref IN (i.source_item_id::text, replace(i.source_item_id::text, '-', '')) " +
        "WHERE f.workspace_id = $1::uuid AND f.kind = ANY($3::text[]) AND f.quote IS NOT NULL AND btrim(f.quote) <> '' AND f.status <> 'rejected' " +
        "AND (f.kind = 'promise_due' OR f.status = 'confirmed' OR f.confidence_label IN ('high', 'medium')) " +
        "AND (f.person_id = ANY($2::uuid[]) OR i.id IS NOT NULL) ORDER BY f.id, i.occurred_at, i.id LIMIT $4::int",
      [ws, [...ids], WHY_NOW_KINDS, MAX_FACTS],
    ),
  );
}

/** Booth visits: the people's captures with the Event's name. */
async function loadVisits(tx: Tx, ws: string, ids: readonly string[]): Promise<Row[]> {
  return rowsOf(
    await tx.query(
      "SELECT c.id, c.person_id, e.name, c.captured_at FROM captures c JOIN events e ON e.id = c.event_id AND e.workspace_id = c.workspace_id " +
        "WHERE c.workspace_id = $1::uuid AND c.person_id = ANY($2::uuid[]) ORDER BY c.captured_at DESC, c.id",
      [ws, [...ids]],
    ),
  );
}

/** "Re: Re: Catalogue for the new term" gives "Catalogue for the new term". */
const bareSubject = (s: string): string | null => {
  const t = s.replace(/^(?:\s*(?:re|fwd?)\s*:\s*)+/i, "").replace(/\s+/g, " ").trim().slice(0, 120);
  return t === "" ? null : t;
};

/** CR1-R36.4: each person's newest email thread (a mail_thread source item one of their email interactions came from). */
async function loadThreads(tx: Tx, ws: string, ids: readonly string[]): Promise<Map<string, ReviveThread>> {
  const out = new Map<string, ReviveThread>();
  const rows = rowsOf(
    await tx.query(
      "SELECT DISTINCT ON (i.person_id) i.person_id, s.id, left(s.text, 4000) AS head, s.author_label FROM interactions i " +
        "JOIN source_items s ON s.id = i.source_item_id AND s.workspace_id = i.workspace_id " +
        "WHERE i.workspace_id = $1::uuid AND i.person_id = ANY($2::uuid[]) AND i.channel = 'email' AND s.kind = 'mail_thread' " +
        "ORDER BY i.person_id, i.occurred_at DESC, i.id DESC",
      [ws, [...ids]],
    ),
  );
  for (const r of rows) {
    const header = /^Subject:[ \t]*(.+)$/im.exec(text(r.head))?.[1] ?? "";
    const label = text(r.author_label);
    out.set(String(r.person_id), { id: String(r.id), subject: bareSubject(header) ?? (label.includes("@") ? null : bareSubject(label)) });
  }
  return out;
}

/** The interaction of a fact's thread that holds it: the one whose text has the fact's value, else the newest. */
function holder(rows: Row[], value: string, quote: string): Row | null {
  const linked = rows.filter((r) => r.interaction_id != null);
  const v = value.trim();
  return (
    linked.find((r) => v !== "" && text(r.summary).includes(v)) ??
    linked.find((r) => text(r.summary).trim() !== "" && quote.includes(text(r.summary).trim())) ??
    linked[linked.length - 1] ??
    null
  );
}

/** The why-now records, interactions and thread of each person, in one workspace transaction. */
async function loadEvidence(tx: Tx, ws: string, ids: readonly string[]): Promise<Map<string, { interactions: AutopsyInteraction[]; whyNow: PersonAutopsyRecords["whyNow"]; thread: ReviveThread | null }>> {
  const out = new Map<string, { interactions: AutopsyInteraction[]; whyNow: { promises: PromiseRecord[]; quotes: QuoteRecord[]; specs: SpecRecord[]; visits: VisitRecord[] }; thread: ReviveThread | null }>();
  if (ids.length === 0) return out;
  const interactions = await loadInteractions(tx, ws, ids);
  const facts = await loadWhyNowFacts(tx, ws, ids);
  const visits = await loadVisits(tx, ws, ids);
  const threads = await loadThreads(tx, ws, ids);
  const entry = (id: string) => {
    let e = out.get(id);
    if (!e) out.set(id, (e = { interactions: interactions.get(id) ?? [], whyNow: { promises: [], quotes: [], specs: [], visits: [] }, thread: threads.get(id) ?? null }));
    return e;
  };
  for (const id of ids) entry(id);

  // Price facts first, so a confirmed fact wins a tie with the interaction that states the same quote.
  const byFactPerson = new Map<string, Row[]>();
  for (const r of facts) {
    const person = r.own_person != null ? String(r.own_person) : r.i_person != null ? String(r.i_person) : null;
    if (!person || !ids.includes(person)) continue;
    if (r.own_person != null && r.i_person != null && String(r.i_person) !== person) continue;
    listOf(byFactPerson, `${String(r.id)}\u0000${person}`).push(r);
  }
  for (const [key, rows] of byFactPerson) {
    const person = key.split("\u0000")[1];
    const f = rows[0];
    const value = text(f.value);
    const quote = text(f.quote);
    const held = holder(rows, value, quote);
    const at = held ? isoOf(held.occurred_at) : null;
    const id = String(f.id);
    const simulated = f.simulated === true;
    const w = entry(person).whyNow;
    if (f.kind === "price") w.quotes.push({ id, quote, amountMinor: rupeeAmountsIn(value)[0] ?? rupeeAmountsIn(quote)[0] ?? null, at, interactionId: held ? String(held.interaction_id) : null, simulated });
    else if (f.kind === "need") w.specs.push({ id, value, quote, at, simulated });
    else if (f.kind === "promise_due") w.promises.push({ id, due: value, quote, simulated });
  }
  // A quote stated in an interaction summary ("Quoted Rs 2,00,000 for the full order"): the deal's own record of its price.
  for (const id of ids) {
    const e = entry(id);
    for (const i of e.interactions) {
      const amount = rupeeAmountsIn(i.summary ?? "")[0];
      if (amount !== undefined && i.summary) e.whyNow.quotes.push({ id: i.id, quote: i.summary, amountMinor: amount, at: i.at, interactionId: i.id, simulated: false });
    }
  }
  for (const r of visits) {
    const at = isoOf(r.captured_at);
    if (at && text(r.name).trim() !== "") entry(String(r.person_id)).whyNow.visits.push({ id: String(r.id), event: text(r.name), at });
  }
  return out;
}

/** The Gate's follow_up answer for one person and channel; any error reads as no basis. */
async function hasBasis(gate: ConsentGate, personId: string, channel: Channel, ctx: WorkspaceContext): Promise<boolean> {
  try {
    return (await gate.allow({ personId, purpose: "follow_up", channel }, ctx)).allowed;
  } catch {
    return false;
  }
}

/**
 * Everything /revival shows as the Deal_Autopsy (CR1-R35, CR1-R36, CR1-R37): the revival data, and for each person with a
 * stalled deal their status, organisation and withdrawal and the records behind the card. The Consent_Gate is asked
 * per channel for active people; withdrawn, erased and minor people are protected and are never offered a revival. For a minor
 * the gate allows a follow_up only under a guardian's receipt (AC-R38.7), so its answer says whether a guardian agreed.
 */
export async function loadAutopsyData(client: TxClient, workspaceId: string): Promise<AutopsyData> {
  const base = await loadRevivalData(client, workspaceId);
  // Only people with a stalled deal are shown (a card or a protected entry), so only they are read and asked about.
  const ids = [...new Set(detectStalled(base.opportunities, base.ctx, base.ctx.stallWindowDays).map((o) => o.personId))];
  const people: Record<string, AutopsyPerson> = {};
  const records: Record<string, PersonAutopsyRecords> = {};
  if (ids.length === 0) return { ...base, people, records };

  const loaded = await withWorkspace(client, workspaceId, async (tx) => {
    const persons = rowsOf(
      await tx.query(
        `SELECT p.id, p.display_name, p.status, p.minor_flag, o.name AS org, w.at AS withdrawn_at, w.actor AS withdrawn_actor, ${GUARDIAN_STATUS_SQL} AS guardian_status, ` +
          "(SELECT i.clear_no FROM interactions i WHERE i.person_id = p.id AND i.workspace_id = p.workspace_id AND i.direction = 'inbound' ORDER BY i.occurred_at DESC, i.id DESC LIMIT 1) AS last_clear_no " +
          "FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id " +
          "LEFT JOIN LATERAL (SELECT e.at, e.actor FROM consent_events e JOIN consent_receipts r ON r.id = e.receipt_id AND r.workspace_id = e.workspace_id " +
          "WHERE r.person_id = p.id AND r.workspace_id = p.workspace_id AND e.kind = 'withdrawn' ORDER BY e.at DESC, e.seq DESC LIMIT 1) w ON true " +
          "WHERE p.workspace_id = $1::uuid AND p.id = ANY($2::uuid[])",
        [workspaceId, ids],
      ),
    );
    const methods = rowsOf(
      await tx.query(
        "SELECT person_id, channel, array_agg(DISTINCT method ORDER BY method) AS methods FROM consent_receipts " +
          "WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) AND purpose = 'follow_up' GROUP BY person_id, channel",
        [workspaceId, ids],
      ),
    );
    const drafts = rowsOf(
      await tx.query(
        `SELECT DISTINCT ON (person_id) person_id, body, evidence_refs, created_at FROM drafts WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) AND ${COUNTED_DRAFT_SQL} ` +
          "ORDER BY person_id, created_at DESC, id DESC",
        [workspaceId, ids],
      ),
    );
    return { persons, methods, drafts, evidence: await loadEvidence(tx, workspaceId, ids) };
  });

  const clearNo = new Map<string, boolean | null>();
  for (const r of loaded.persons) {
    const id = String(r.id);
    const status = statusOf(r.status);
    people[id] = {
      id,
      name: text(r.display_name),
      organisation: r.org == null || text(r.org).trim() === "" ? null : text(r.org),
      status,
      minor: r.minor_flag !== false,
      guardianConfirmed: r.guardian_status === "confirmed",
      withdrawnAt: isoOf(r.withdrawn_at),
      withdrawnByReceipt: text(r.withdrawn_actor).startsWith("person:"),
    };
    clearNo.set(id, typeof r.last_clear_no === "boolean" ? r.last_clear_no : null);
  }
  const methodsOf = new Map<string, string[]>();
  for (const r of loaded.methods) methodsOf.set(`${String(r.person_id)}:${text(r.channel)}`, Array.isArray(r.methods) ? r.methods.map(String) : []);
  const draftOf = new Map<string, AutopsyDraft>();
  for (const r of loaded.drafts) {
    const at = isoOf(r.created_at);
    if (!at) continue;
    const ev = typeof r.evidence_refs === "string" ? JSON.parse(r.evidence_refs) : r.evidence_refs;
    draftOf.set(String(r.person_id), { createdAt: at, text: editableText(text(r.body)), sources: sourcesOf(ev) });
  }

  const gate = createConsentGate({ store: createPgConsentStore(client) });
  for (const id of ids) {
    const p = people[id];
    const ev = loaded.evidence.get(id);
    const askGate = p !== undefined && p.status === "active";
    const basis = {
      whatsapp: askGate ? await hasBasis(gate, id, "whatsapp", base.ctx) : false,
      email: askGate ? await hasBasis(gate, id, "email", base.ctx) : false,
    };
    // A guardian agreed when their request was confirmed and the gate still allows an admissions follow-up (not withdrawn).
    if (p?.minor) p.guardianAgreed = p.guardianConfirmed === true && (basis.whatsapp || basis.email);
    records[id] = {
      interactions: ev?.interactions ?? [],
      whyNow: ev?.whyNow ?? NO_WHY_NOW,
      thread: ev?.thread ?? null,
      basis,
      basisMethods: { whatsapp: methodsOf.get(`${id}:whatsapp`) ?? [], email: methodsOf.get(`${id}:email`) ?? [] },
      lastInboundClearNo: clearNo.get(id) ?? null,
      latestDraft: draftOf.get(id) ?? null,
    };
  }
  return { ...base, people, records };
}
