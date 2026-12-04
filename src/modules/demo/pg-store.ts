// Postgres DemoStore (task 25.2, AC-R13.1, AC-R13.2a, AC-R13.2c, AC-R27.6). Two roles, as for real accounts:
// - the copy's rows (workspace, member, events with their visitor_form tokens, the seed's captures) are written as ap_app in one
//   workspace transaction, so RLS applies;
// - the user and the session go through ap_web_login: demo_create_user (0017) and auth_create_session (0012), the only way to
//   reach users and sessions.
// If the second part fails the copy has no user and is purged when it expires (24 hours).
// The owner's copy also holds the dashboard cases (CR1-R49.1, loadSeedCases). They go through the App's own writers: the
// PersonWriter (with its audit rows), the BasisRecorder (signed receipts appended to the ledger), the withdrawal service and the
// pipeline's stage move, all joining the copy's one transaction.
// CR2-R31.4 (W5-04): then the sample Reminders (the reminder service) and the sample campaign (createCampaign and launchWave,
// so the Consent_Gate decides each draft), in the same transaction. The campaign needs `appBaseUrl` for its drafts' receipt
// link; without it (the Kiro Lab sandbox, most tests) only the Reminders are written.
import { randomUUID } from "node:crypto";
import { withWorkspace, type TxClient, type TxRunner } from "../../platform/tenancy/index.ts";
import { createPgAuditWriter, recordAudit } from "../../platform/audit/index.ts";
import { createKeyService } from "../../platform/keys/index.ts";
import { cardLineBox, cardPng } from "../../platform/simulators/card-photo.ts";
import { createLedger } from "../consent/ledger/index.ts";
import { createPgConsentStore } from "../consent/ledger/pg-store.ts";
import { createReceiptSigner } from "../consent/receipt/index.ts";
import { createBasisRecorder, type BasisRecorder } from "../consent/gate/basis.ts";
import type { Channel, ConsentPurpose } from "../consent/types.ts";
import { rupees, type SeedCapture, type SeedCardText, type SeedCase, type SeedStalledDeal } from "../../../seed/index.ts";
import type { CardField, ExtractedCard } from "../cards/index.ts";
import { createWithdrawalService, type WithdrawalService } from "../drafts/index.ts";
import { createPgDraftStore } from "../drafts/pg-store.ts";
import { normaliseEmail, normalisePhone } from "../identity/index.ts";
import { createPgPersonDirectory } from "../identity/pg-store.ts";
import { upsertOrganisation } from "../people/organisations.ts";
import { moveStage } from "../pipeline/pg-store.ts";
import { createPgPersonWriter } from "../../views/public-store.ts";
import type { PersonWriter } from "../../views/public-consent.ts";
import type { DemoCampaignSample, DemoCopyPlan, DemoSamples, DemoStore } from "./index.ts";
import type { DemoNextLookups } from "../../views/demo-next.ts";
import { createCampaign, createPgLaunchStore } from "../campaigns/pg-store.ts";
import { launchWave } from "../campaigns/launch.ts";
import { createPgAudienceReader } from "../consent/audience-pg.ts";
import { createPgComposer } from "../drafts/compose-pg.ts";
import { ownIdentifiers } from "../../ops/contracts.ts";
import { createPgReminderStore } from "../next-action/reminders-pg-store.ts";
import { actingAs, addDays, createReminderService, reminderToday } from "../next-action/reminders.ts";
import { parseGuardianContact, type GuardianStore } from "../guardian/index.ts";
import { createMinorPerson, createPgGuardianStore } from "../guardian/pg-store.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** The demo business's grievance contact: a reserved .test address, so imports and events work at once (AC-R14.5). */
export const DEMO_GRIEVANCE_CONTACT = "grievance@sharma-supplies.test";

const DAY_MS = 86_400_000;

/**
 * The conversation behind the stalled deal (seed history), oldest first, six days apart and ending at the last interaction.
 * The last line is theirs and is not a no (clear_no = false).
 */
export function dealHistory(d: SeedStalledDeal): { channel: "email" | "whatsapp" | "meeting"; direction: "inbound" | "outbound"; at: string; summary: string; quotesPrice?: boolean }[] {
  const last = new Date(d.lastInteractionAt).getTime();
  const n = d.history.length;
  return d.history.map((h, i) => ({ ...h, at: new Date(last - (n - 1 - i) * 6 * DAY_MS).toISOString() }));
}

export function createPgDemoStore(app: TxClient, auth: Pick<TxClient, "query">, opts: { masterKey?: string; appBaseUrl?: string } = {}): DemoStore {
  return {
    async create(plan: DemoCopyPlan) {
      const w = plan.workspace;
      await withWorkspace(app, w.id, async (tx) => {
        await tx.query(
          "INSERT INTO workspaces (id, name, sandbox, signing_key_id, timezone, demo_expires_at, grievance_contact, clock_offset_days, stall_window_days) VALUES ($1::uuid, $2, true, $3, $4, $5::timestamptz, $6, 0, $7::int)",
          [w.id, w.name, w.signingKeyId, w.timezone, w.demoExpiresAt, DEMO_GRIEVANCE_CONTACT, w.stallWindowDays],
        );
        // CR1-R56.8: the copy gets the Demo plan (Addendum 16.12) in its own transaction, so a copy never exists without it
        // while a Demo version is published (assign_demo_plan, migration 0036).
        await tx.query("SELECT assign_demo_plan($1::uuid)", [w.id]);
        const member = String(rowsOf(await tx.query("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3) RETURNING id", [w.id, plan.member.userId, plan.member.role]))[0].id);
        for (const e of plan.events) {
          await tx.query(
            `INSERT INTO events (id, workspace_id, name, kind, venue, starts_on, ends_on, notice_version, notice_text, qr_token_hash)
             VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::date, $7::date, $8, $9, $10)`,
            [e.id, w.id, e.name, e.kind, e.venue, e.startsOn, e.endsOn, e.noticeVersion, e.noticeText, e.tokenHash],
          );
          await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'visitor_form', $3::uuid)", [w.id, e.tokenHash, e.id]);
          // The seed's booth captures arrive already read (Simulated), so the capture review list and Event summary have content.
          for (const [i, c] of e.captures.entries()) {
            const person = c.savedAsPerson ? await loadSavedCard(tx, w.id, e, c) : null;
            await tx.query(
              `INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, note, status, fields, simulated, person_id)
               VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::timestamptz, $6, 'card_given', $7, 'done', $8::jsonb, true, $9::uuid)`,
              [w.id, e.id, `seed-${e.id.slice(0, 8)}-${i}`, member, `${e.endsOn}T10:00:00Z`, c.hot ? "hot" : "warm", c.note || null, JSON.stringify({ name: c.name, organisation: c.organisation, title: c.title, email: c.email, phone: c.phone }), person],
            );
          }
        }
        if (plan.stalledDeal && opts.masterKey) await loadStalledDeal(tx, app, plan, member, plan.stalledDeal, opts.masterKey);
        // After the stalled deal, so its rows and its two receipts come first, as before the cases were added.
        if (plan.cases.length > 0 && opts.masterKey) await loadSeedCases(tx, app, plan, member, opts.masterKey);
        // After the cases, whose people the samples are about. The campaign's drafts need the copy's address for their link.
        if (plan.samples && opts.masterKey) {
          await loadSampleReminders(app, plan, member, plan.samples);
          if (opts.appBaseUrl) await loadSampleCampaign(app, plan, member, plan.samples.campaign, opts.appBaseUrl);
        }
        await recordAudit(tx, { workspaceId: w.id, clockOffsetDays: 0 }, { actor: member, action: "demo.create", entity: "workspace", entityId: w.id, before: null, after: { persona: plan.persona, events: plan.events.length, cases: plan.cases.length } });
      });
      await auth.query("SELECT demo_create_user($1::uuid, $2, $3::uuid)", [plan.member.userId, plan.member.email, w.id]);
    },
    async createSession(userId, tokenHash, expiresAt) {
      await auth.query("SELECT auth_create_session($1::uuid, $2, $3::timestamptz)", [userId, tokenHash, expiresAt.toISOString()]);
    },
  };
}

/** True when the workspace is a live Demo_Copy; demo actions run only there. */
export async function isDemoCopy(client: TxClient, workspaceId: string): Promise<boolean> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const r = rowsOf(await tx.query("SELECT demo_expires_at > now() AS live FROM workspaces WHERE id = $1::uuid AND demo_expires_at IS NOT NULL", [workspaceId]))[0];
    return r?.live === true;
  });
}

/**
 * The id of the copy's person with this display name, for the showcase and Judge_Tour links that open a sample person's page
 * (src/views/demo-next.ts). The oldest row wins, so a person a visitor adds later under the same name never takes the link.
 */
export async function demoPersonByName(client: TxClient, workspaceId: string, name: string): Promise<string | null> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const r = rowsOf(await tx.query("SELECT id FROM people WHERE workspace_id = $1::uuid AND display_name = $2 ORDER BY created_at, id LIMIT 1", [workspaceId, name]))[0];
    return r ? String(r.id) : null;
  });
}

/** The copy-only pages a demo sign-in or a Judge_Tour step opens (src/views/demo-next.ts): Expo Mode and a sample person. */
export function demoNextLookupsFor(client: TxClient, workspaceId: string): DemoNextLookups {
  return { boothEvent: () => demoExpoEvent(client, workspaceId), personByName: (name) => demoPersonByName(client, workspaceId, name) };
}

/**
 * The Event Expo Mode opens on in a demo copy (CR-02 W6-04, CR2-R32.8): the most recent trade show, as demoBoothEvent; in a
 * copy without one (the admissions officer's), the most recent college fair, where Expo Mode asks each visitor's age.
 */
export async function demoExpoEvent(client: TxClient, workspaceId: string): Promise<string | null> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const r = rowsOf(
      await tx.query(
        "SELECT id FROM events WHERE workspace_id = $1::uuid AND kind IN ('trade_show', 'college_fair') ORDER BY kind = 'trade_show' DESC, ends_on DESC NULLS LAST, created_at DESC LIMIT 1",
        [workspaceId],
      ),
    )[0];
    return r ? String(r.id) : null;
  });
}

/** The Event a booth visitor signs up at in the demo: the most recent trade show. */
export async function demoBoothEvent(client: TxClient, workspaceId: string): Promise<string | null> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const r = rowsOf(await tx.query("SELECT id FROM events WHERE workspace_id = $1::uuid AND kind = 'trade_show' ORDER BY ends_on DESC NULLS LAST, created_at DESC LIMIT 1", [workspaceId]))[0];
    return r ? String(r.id) : null;
  });
}

/**
 * A card saved as a Person before the copy was made (seed `savedAsPerson`, AC-R13.7, AC-R46.5): the organisation, the person
 * with the card's email and phone (normalised as identities hold them), the card text as a Source_Item (kind capture) and the
 * capture on their Timeline with it as Evidence. No Basis is recorded: the card says nothing about consent to messages.
 */
async function loadSavedCard(tx: TxClient, ws: string, e: DemoCopyPlan["events"][number], c: SeedCapture): Promise<string> {
  const org = await upsertOrganisation(tx, ws, c.organisation);
  const person = String(rowsOf(await tx.query("INSERT INTO people (workspace_id, display_name, title, organisation_id) VALUES ($1::uuid, $2, $3, $4::uuid) RETURNING id", [ws, c.name, c.title, org]))[0].id);
  const ids: [string, string | null][] = [["email", normaliseEmail(c.email)], ["phone", normalisePhone(c.phone)]];
  for (const [kind, value] of ids) {
    if (value) await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, $3, $4)", [ws, person, kind, value]);
  }
  await cardOnTimeline(tx, ws, e.name, `${e.endsOn}T10:00:00Z`, c, person);
  return person;
}

/** A captured card on its person's Timeline: the card text as a Source_Item (kind capture) and the meeting it records as Evidence. */
async function cardOnTimeline(tx: TxClient, ws: string, eventName: string, at: string, c: Pick<SeedCapture, "name" | "title" | "organisation" | "email" | "phone" | "note">, person: string): Promise<void> {
  const card = [c.name, c.title, c.organisation, c.email, c.phone, c.note ? `Note: ${c.note}` : null].filter((x): x is string => !!x).join("\n");
  const item = String(rowsOf(await tx.query("INSERT INTO source_items (workspace_id, kind, occurred_at, author_label, text) VALUES ($1::uuid, 'capture', $2::timestamptz, $3, $4) RETURNING id", [ws, at, `${eventName}, card of ${c.name}`, card]))[0].id);
  await tx.query("INSERT INTO interactions (workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary) VALUES ($1::uuid, $2::uuid, $3::uuid, 'capture', 'met', $4::timestamptz, $5)", [
    ws,
    person,
    item,
    at,
    `Card given at ${eventName}${c.note ? `: ${c.note}` : ""}`,
  ]);
}

/**
 * The mail thread the stalled deal was talked over in: the sample mailbox's thread with Kabir Mehta (seed/mailbox.ts), whose
 * older mails join him on import. Its subject labels the source item of the quote line, so an email revival replies on it
 * (CR1-R36.4) before and after that import.
 */
export const STALLED_DEAL_THREAD = "Catalogue for the new term";

/**
 * The owner copy's stalled deal (seed: "Went quiet after the price, 4 months ago, score 82"): the organisation, the person with
 * their email, the conversation with the last reply assessed as not a no, the open Opportunity with its stall reason, and an
 * import_existing_conversation receipt, so the Consent_Gate allows a revival on email. The line that quotes the price is kept
 * as a source item with a confirmed price Fact quoting it, as for the dashboard cases' priced deals, so the Today quoted value
 * and the board's sums count the deal (they count only values a price Fact with a quote backs).
 */
async function loadStalledDeal(tx: TxClient, app: TxClient, plan: DemoCopyPlan, member: string, d: SeedStalledDeal, masterKey: string): Promise<void> {
  const ws = plan.workspace.id;
  const ctx = { workspaceId: ws, clockOffsetDays: 0 };
  const org = await upsertOrganisation(tx, ws, d.organisation);
  const person = String(rowsOf(await tx.query("INSERT INTO people (workspace_id, display_name, organisation_id) VALUES ($1::uuid, $2, $3::uuid) RETURNING id", [ws, d.person, org]))[0].id);
  await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'email', $3)", [ws, person, normaliseEmail(d.email)]);
  await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, 'phone', $3)", [ws, person, normalisePhone(d.phone)]);
  let priceLine: { itemId: string; quote: string } | null = null;
  for (const h of dealHistory(d)) {
    let item: string | null = null;
    if (h.quotesPrice) {
      const kind = h.channel === "whatsapp" ? "chat_window" : "mail_thread";
      item = String(rowsOf(await tx.query("INSERT INTO source_items (workspace_id, kind, occurred_at, author_label, text) VALUES ($1::uuid, $2, $3::timestamptz, $4, $5) RETURNING id", [ws, kind, h.at, STALLED_DEAL_THREAD, h.summary]))[0].id);
      priceLine = { itemId: item, quote: h.summary };
    }
    await tx.query("INSERT INTO interactions (workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::timestamptz, $7, $8)", [
      ws,
      person,
      item,
      h.channel,
      h.direction,
      h.at,
      h.summary,
      h.direction === "inbound" ? false : null,
    ]);
  }
  await tx.query(
    // The seeded reason is the reading the Simulator gives for this history (tests/unit/simulator-stall-reason.test.ts), so it is
    // labelled Simulated like one (CR1-R14.1).
    "INSERT INTO opportunities (workspace_id, person_id, organisation_id, stage, value_minor, currency, last_activity_at, stall_reason, stall_reason_simulated) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'INR', $6::timestamptz, $7, true)",
    [ws, person, org, d.stage, d.valueQuoted * 100, d.lastInteractionAt, d.stallReason],
  );
  if (priceLine) {
    // Confirmed in Review earlier, so it is not waiting there (the same row the dashboard cases' priced deals get).
    await tx.query(
      "INSERT INTO facts (workspace_id, person_id, kind, value, quote, source_ref, confidence_label, status, simulated) VALUES ($1::uuid, $2::uuid, 'price', $3::jsonb, $4, $5, 'high', 'confirmed', false)",
      [ws, person, JSON.stringify(rupees(d.valueQuoted)), priceLine.quote, priceLine.itemId.replace(/-/g, "")],
    );
  }
  const consent = createPgConsentStore(app);
  const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys: createKeyService(masterKey), signingKeyId: plan.workspace.signingKeyId }), ledger: createLedger({ store: consent }), store: consent });
  // The deal was talked over by mail and on WhatsApp, so the earlier conversation is a Basis on both channels (AC-R36.7), each
  // limited to that conversation, and the Consent_Gate decides each Draft as usual (AC-R46.7: revive and open in WhatsApp).
  await recorder.recordImportedConversation(
    { personId: person, channel: "email", noticeVersion: "v1", conversationRef: "seed:mailbox:catalogue-for-the-new-term", subject: "catalogue for the new term", capturedBy: member, personal: { name: d.person, email: d.email } },
    ctx,
  );
  if (d.history.some((h) => h.channel === "whatsapp")) {
    await recorder.recordImportedConversation(
      { personId: person, channel: "whatsapp", noticeVersion: "v1", conversationRef: "seed:whatsapp:kabir-mehta", subject: `WhatsApp chat with ${d.person}`, capturedBy: member, personal: { name: d.person, phone: d.phone } },
      ctx,
    );
  }
}

// ---- The dashboard cases (CR1-R49.1, OD-V = B) ----

const CARD_FIELD_ORDER = ["name", "title", "organisation", "phone", "email", "website"] as const;
const CARD_CONFIDENCE: Record<(typeof CARD_FIELD_ORDER)[number], number> = { name: 0.97, title: 0.88, organisation: 0.93, phone: 0.95, email: 0.96, website: 0.9 };

/**
 * The read card a capture keeps until review, in the form finishCapture stores it (captures.card): each field with the region it
 * was read from. Line i of the card sits where the card photo draws it (cardLineBox), so the review outline and the card X-ray
 * line up with the kept photo.
 */
export function seedCardReading(cardId: string, c: SeedCardText): ExtractedCard {
  const field = (name: (typeof CARD_FIELD_ORDER)[number]): CardField => {
    const i = CARD_FIELD_ORDER.indexOf(name);
    return { value: c[name], confidence: CARD_CONFIDENCE[name], regionId: `r${i + 1}`, box: cardLineBox(i) };
  };
  return { cardId, name: field("name"), title: field("title"), organisation: field("organisation"), phones: [field("phone")], emails: [field("email")], website: field("website"), address: null, other: [] };
}

/** The kept photo of the seed's read card. Its bytes are the same in every copy, so it is drawn once per process. */
let seedPhoto: Buffer | null = null;
const seedCardPhoto = (): Buffer => (seedPhoto ??= cardPng(Buffer.from("seed card, CR1-R49.1")));

/** captures.fields: for a read card as the capture job leaves them (cardFields), otherwise as the seed's other captures hold them. */
const captureFields = (c: SeedCase, card: SeedCardText | undefined): Record<string, unknown> =>
  card
    ? { name: card.name, title: card.title, organisation: card.organisation, email: card.email.toLowerCase(), phone: card.phone, website: card.website }
    : { name: c.person.name, organisation: c.person.organisation, title: null, email: c.person.email, phone: c.person.phone };

interface CaseDeps {
  ws: string;
  ctx: { workspaceId: string; clockOffsetDays: number };
  member: string;
  plan: DemoCopyPlan;
  people: PersonWriter;
  recorder: BasisRecorder;
  withdrawal: WithdrawalService;
  /** Guardian_Requests (CR1-R46.1), for a minor at the college fair. */
  guardians: GuardianStore;
  /** The copy's client, for the services that open their own (joined) workspace scope. */
  app: TxClient;
}

/**
 * Writes each case of the seed (CR1-R49.1) into the owner's copy. Every writer runs on `app`, a createPgTx client, so each joins
 * the copy's one transaction: a failure part-way leaves no copy at all.
 */
async function loadSeedCases(tx: TxClient, app: TxClient, plan: DemoCopyPlan, member: string, masterKey: string): Promise<void> {
  const ws = plan.workspace.id;
  const consent = createPgConsentStore(app);
  const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys: createKeyService(masterKey), signingKeyId: plan.workspace.signingKeyId }), ledger: createLedger({ store: consent }), store: consent });
  const withdrawal = createWithdrawalService({
    recorder,
    consent,
    store: createPgDraftStore(app),
    people: createPgPersonDirectory(app),
    // The service runs its steps as one transaction; on `app` that scope is the copy's transaction, already open.
    tx: { run: (workspaceId, fn) => withWorkspace(app, workspaceId, () => fn()) },
    audit: createPgAuditWriter(app),
  });
  const guardians = createPgGuardianStore(app, { masterKey });
  const deps: CaseDeps = { ws, ctx: { workspaceId: ws, clockOffsetDays: 0 }, member, plan, people: createPgPersonWriter(app), recorder, withdrawal, guardians, app };
  for (const c of plan.cases) await loadSeedCase(tx, deps, c);
}

async function loadSeedCase(tx: TxClient, d: CaseDeps, c: SeedCase): Promise<void> {
  const { ws, ctx, member } = d;
  const p = c.person;
  const email = normaliseEmail(p.email);
  const phone = normalisePhone(p.phone);
  const eventKey = c.source.kind === "conversation" ? null : c.source.event;
  const event = eventKey === null ? null : (d.plan.events.find((e) => e.key === eventKey) ?? null);
  if (eventKey !== null && !event) throw new Error(`seed case ${c.key} names an event the copy does not hold`);

  // The person, the way they arrived: the Visitor_Form and a card go through the PersonWriter (its audit row names the visitor or
  // the staff member); an earlier conversation is written as the stalled deal's person is, as an import leaves it.
  let person: string;
  if (c.minor) {
    // The college fair form answered "No, I am under 18" (AC-R38.2): the person with the name only, marked as under 18, and
    // the pending Guardian_Request with the contact the student gave, as submitVisitor records them.
    if (c.source.kind !== "booth_form" || !event) throw new Error(`seed case ${c.key}: a minor arrives through the booth form at an Event`);
    person = await createMinorPerson(tx, ws, p.name, { actor: null, action: "person.create_from_visitor_form" }, ctx);
    const contact = c.guardian ? parseGuardianContact(c.guardian.contact) : null;
    if (c.guardian && !contact) throw new Error(`seed case ${c.key}: the guardian contact is not a phone or an email`);
    if (contact) await d.guardians.create(ws, { personId: person, eventId: event.id, contact, actor: `person:${person}` }, ctx);
  } else if (c.source.kind === "conversation") {
    const org = await upsertOrganisation(tx, ws, p.organisation);
    person = String(rowsOf(await tx.query("INSERT INTO people (workspace_id, display_name, organisation_id) VALUES ($1::uuid, $2, $3::uuid) RETURNING id", [ws, p.name, org]))[0].id);
    for (const [kind, value] of [["email", email], ["phone", phone]] as const) {
      if (value) await tx.query("INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, $3, $4)", [ws, person, kind, value]);
    }
  } else {
    const by = c.source.kind === "booth_form" ? ({ via: "visitor_form", ctx } as const) : ({ via: "card_capture", actor: member, ctx } as const);
    person = await d.people.ensure(ws, { name: p.name, organisation: p.organisation, email, phone }, by);
  }

  if (c.capture) {
    if (!event) throw new Error(`seed case ${c.key} has a capture but no event`);
    const k = c.capture;
    const id = randomUUID();
    const card = k.card ? JSON.stringify(seedCardReading(id, k.card)) : null;
    await tx.query(
      `INSERT INTO captures (id, workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, note, status, fields, simulated, person_id, card, image, image_type)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6::timestamptz, $7, $8, $9, 'done', $10::jsonb, true, $11::uuid, $12::jsonb, $13, $14)`,
      [id, ws, event.id, `seed-case-${c.key}`, member, k.capturedAt, k.tag, k.agreement, k.note, JSON.stringify(captureFields(c, k.card)), person, card, card ? seedCardPhoto() : null, card ? "png" : null],
    );
    await cardOnTimeline(tx, ws, event.name, k.capturedAt, { name: p.name, title: k.card?.title ?? null, organisation: p.organisation, email: p.email ?? null, phone: p.phone ?? null, note: k.note }, person);
  }

  // The history, oldest first. Their messages were read and are not a no (clear_no = false), as for the stalled deal. The line
  // that quotes the price is kept as a source item, so the price Fact below quotes words found in it.
  let priceLine: { itemId: string; quote: string } | null = null;
  for (const h of c.history) {
    let item: string | null = null;
    if (h.quotesPrice) {
      const kind = h.channel === "whatsapp" ? "chat_window" : "mail_thread";
      const label = c.source.kind === "conversation" ? c.source.subject : `${p.name}, ${p.organisation ?? "no organisation"}`;
      item = String(rowsOf(await tx.query("INSERT INTO source_items (workspace_id, kind, occurred_at, author_label, text) VALUES ($1::uuid, $2, $3::timestamptz, $4, $5) RETURNING id", [ws, kind, h.at, label, h.summary]))[0].id);
      priceLine = { itemId: item, quote: h.summary };
    }
    await tx.query("INSERT INTO interactions (workspace_id, person_id, source_item_id, channel, direction, occurred_at, summary, clear_no) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::timestamptz, $7, $8)", [
      ws,
      person,
      item,
      h.channel,
      h.direction,
      h.at,
      h.summary,
      h.direction === "inbound" ? false : null,
    ]);
  }

  let deal: string | null = null;
  if (c.deal) {
    const org = rowsOf(await tx.query("SELECT organisation_id FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, person]))[0]?.organisation_id ?? null;
    const last = [...c.history.map((h) => h.at), ...(c.capture ? [c.capture.capturedAt] : [])].sort().at(-1) ?? null;
    // A won deal is stored open first; the stage move below closes it, with its history row and audit row (migration 0022).
    const stage = c.deal.stage === "won" ? "negotiating" : c.deal.stage;
    deal = String(
      rowsOf(
        await tx.query(
          "INSERT INTO opportunities (workspace_id, person_id, organisation_id, stage, value_minor, currency, last_activity_at, stall_reason, stall_reason_simulated) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, 'INR', $6::timestamptz, $7, $8) RETURNING id",
          // A seeded stall reason is the reading the Simulator gives for this history (tests/unit/seed-cases.test.ts), so it is
          // labelled Simulated like the stalled deal's (CR1-R14.1).
          [ws, person, org, stage, c.deal.valueQuoted === null ? null : c.deal.valueQuoted * 100, last, c.deal.stallReason, c.deal.stallReason !== null],
        ),
      )[0].id,
    );
    if (priceLine && c.deal.valueQuoted !== null) {
      // Confirmed in Review earlier, so it is not waiting there; the Today quoted value counts only deals backed by such a Fact.
      await tx.query(
        "INSERT INTO facts (workspace_id, person_id, kind, value, quote, source_ref, confidence_label, status, simulated) VALUES ($1::uuid, $2::uuid, 'price', $3::jsonb, $4, $5, 'high', 'confirmed', false)",
        [ws, person, JSON.stringify(rupees(c.deal.valueQuoted)), priceLine.quote, priceLine.itemId.replace(/-/g, "")],
      );
    }
  }

  await recordCaseBasis(d, c, person, email, phone, event);

  if (c.deal?.stage === "won" && deal) {
    const moved = await moveStage(d.app, ctx, deal, "won", member);
    if (!moved.ok) throw new Error(`seed case ${c.key}: the deal could not be moved to won (${moved.code})`);
  }
  if (c.withdrawn) await d.withdrawal.withdraw({ personId: person, purpose: "all", actor: `person:${person}` }, ctx);
}

/**
 * The follow-up basis each way in records (AC-R36.1, AC-R36.3, AC-R36.7): the booth form's ticked follow-up (one receipt per
 * contact given, as submitVisitor records them), the card given at the Event, or the earlier conversation. A minor's booth form
 * records nothing until a guardian agrees.
 */
async function recordCaseBasis(d: CaseDeps, c: SeedCase, person: string, email: string | null, phone: string | null, event: DemoCopyPlan["events"][number] | null): Promise<void> {
  if (c.minor) return;
  const p = c.person;
  const personal: Record<string, string> = { name: p.name };
  if (email) personal.email = email;
  if (phone) personal.phone = phone;
  const s = c.source;
  if (s.kind === "conversation") {
    const ref = `seed:mailbox:${s.subject.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
    await d.recorder.recordImportedConversation({ personId: person, channel: "email", noticeVersion: "v1", conversationRef: ref, subject: s.subject, capturedBy: d.member, personal: { name: p.name, ...(email ? { email } : {}) } }, d.ctx);
    return;
  }
  if (!event) throw new Error(`seed case ${c.key} has no event for its basis`);
  if (s.kind === "card") {
    if (c.capture?.agreement !== "card_given") throw new Error(`seed case ${c.key}: a card basis needs a card given for a follow-up`);
    await d.recorder.recordCardGiven({ personId: person, channel: email ? "email" : "whatsapp", capturedBy: d.member, noticeVersion: event.noticeVersion, personal }, d.ctx);
    return;
  }
  const ticks: { purpose: ConsentPurpose; channel: Channel }[] = [
    ...(email ? [{ purpose: "follow_up" as const, channel: "email" as const }] : []),
    ...(phone ? [{ purpose: "follow_up" as const, channel: "whatsapp" as const }] : []),
  ];
  if (p.organisation) personal.organisation = p.organisation;
  await d.recorder.recordSelfQr({ personId: person, noticeVersion: event.noticeVersion, personal, ticks, evidenceRef: `event:${event.id};form:${randomUUID()}` }, d.ctx);
}

// ---- The sample Reminders and campaign (CR2-R31.4) ----

/** A seeded person of the copy, by the seed's name; the sample is about them, so a missing one is a broken seed. */
async function samplePerson(app: TxClient, ws: string, name: string): Promise<string> {
  const id = await demoPersonByName(app, ws, name);
  if (!id) throw new Error("a demo sample names a person the copy does not hold");
  return id;
}

/**
 * The sample Reminders, through the reminder service on the copy's client (reminders-pg-store.ts: the person check, the row and
 * its audit row). The rules refuse a day before today, so an overdue reminder is set on the day it fell due, with the Clock of
 * that day, as it would have been; one due later is set now. Every date is from the copy's Clock reading (plan.createdAt).
 */
async function loadSampleReminders(app: TxClient, plan: DemoCopyPlan, member: string, samples: DemoSamples): Promise<void> {
  const ws = plan.workspace.id;
  const store = createPgReminderStore(app);
  const ctx = actingAs({ workspaceId: ws, clockOffsetDays: 0 }, member);
  for (const r of samples.reminders) {
    const setOn = Math.min(0, r.dueInDays);
    const system = () => new Date(Date.parse(plan.createdAt) + setOn * DAY_MS);
    const dueOn = addDays(reminderToday(ctx, plan.workspace.timezone, system), r.dueInDays - setOn);
    await createReminderService({ store, system }).schedule({ personId: await samplePerson(app, ws, r.person), dueOn, kind: r.kind, note: r.note }, ctx);
  }
}

/**
 * The sample campaign: saved as the owner saves one (createCampaign, with its audit row), then its first wave launched through
 * launchWave on the copy's client, so the audience comes from eligibleAudience and each draft from composeDraft, which asks the
 * Consent_Gate again at the insert: a person without a follow-up basis on the channel gets no draft. The drafts wait on the
 * Approval desk and nothing is sent. They are the seed's sample text, so they are labelled Simulated like the seed's other
 * sample output (AC-R13.1).
 */
async function loadSampleCampaign(app: TxClient, plan: DemoCopyPlan, member: string, c: DemoCampaignSample, appBaseUrl: string): Promise<void> {
  const ws = plan.workspace.id;
  const ctx = { workspaceId: ws, clockOffsetDays: 0 };
  const id = await createCampaign(app, ctx, member, { name: c.name, purpose: c.purpose, channel: c.channel, filter: c.filter, template: { subject: c.channel === "email" ? c.subject : null, body: c.body } });
  // Every step joins the copy's one transaction, already open on `app`.
  const joined: TxRunner = { run: (workspaceId, fn) => withWorkspace(app, workspaceId, () => fn()) };
  const compose = createPgComposer({ client: app, appBaseUrl, actor: member });
  const r = await launchWave(
    {
      inTransaction: (workspaceId, fn) => joined.run(workspaceId, fn),
      store: createPgLaunchStore(app),
      audience: createPgAudienceReader({ client: app, runner: joined }),
      compose: (input, at) => compose({ ...input, simulated: true }, at),
      ownIdentifiers,
    },
    { campaignId: id, wave: 1, actor: member },
    ctx,
  );
  if (!r.ok) throw new Error(`the sample campaign's first wave was not launched (${r.code})`);
}
