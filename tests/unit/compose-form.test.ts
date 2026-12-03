// CR2-R19.1 (W2-B4): the manual composer's server side. composeOptions (src/modules/drafts/compose-options.ts) answers, per
// Purpose and channel, what composeDraft would answer before the text checks (checked against createComposer on the same
// fakes, for every purpose x channel, in several person states); composeAction is the pure handler of POST /api/drafts/compose
// (origin manual, the member as actor, the person's own sources, fixed 303 codes); composeCheckAction is the composer's branch
// of POST /api/drafts/check. Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHANNELS, PURPOSES } from "../../src/modules/drafts/index.ts";
import { BLOCK_MESSAGES, createComposer, noChannelMessage } from "../../src/modules/drafts/compose.ts";
import { composeOptions, type ComposeChannelOption, type ComposeOptionsDeps } from "../../src/modules/drafts/compose-options.ts";
import type { ComposeDraftInput, ComposeResult } from "../../src/modules/drafts/contracts.ts";
import { BLOCK_REASONS } from "../../src/modules/drafts/contracts.ts";
import {
  COMPOSE_ERRORS,
  COMPOSE_NOTICES,
  COMPOSE_ROUTE,
  COMPOSER_PAGE,
  MAX_COMPOSE_BODY,
  MAX_COMPOSE_SUBJECT,
  PERSON_NOT_FOUND,
  blockedCode,
  composeAction,
  composeCheckAction,
  composeErrorMessage,
  composeLocation,
  composeNoticeMessage,
  isComposeCheck,
  parseComposeCheck,
  parseComposeForm,
  safeComposeBack,
} from "../../src/modules/drafts/compose-form.ts";
import { MAX_BODY_CHARS, MAX_SUBJECT_CHARS } from "../../src/views/approvals.ts";
import { COMPOSER_ACTION, COMPOSER_MAX_BODY, COMPOSER_MAX_SUBJECT } from "../../src/views/composer.ts";
import { CHECK_ERRORS } from "../../src/views/draft-number-check.ts";
import { checkText } from "../../scripts/check-copy.ts";
import type { ConsentPurpose } from "../../src/modules/consent/types.ts";
import type { PersonContact } from "../../src/modules/drafts/index.ts";
import { buildDrafts, EMAIL_ADDR, PHONE } from "./drafts-fakes.ts";
import { CTX, PERSON, STAFF } from "./consent-fakes.ts";

const NO_OWN = { phones: [], emails: [], gstins: [], skus: [] };
const SOURCES = [{ id: "fact:1", text: "40 desks at 2450 each" }];

function setup(opts: { people?: PersonContact[]; saidNo?: boolean } = {}) {
  const b = buildDrafts(opts.people ? { people: opts.people } : {});
  const saidNo = async () => opts.saidNo === true;
  const optionDeps: ComposeOptionsDeps = { gate: b.gate, people: b.people, saidNo, profile: async () => ({ name: "Asha Rao", sources: SOURCES }) };
  const compose = createComposer({ drafts: b.drafts, gate: b.gate, people: b.people, ownIdentifiers: async () => NO_OWN, saidNo });
  return { ...b, optionDeps, compose };
}

const grant = (b: ReturnType<typeof setup>, ticks: { purpose: ConsentPurpose; channel: "whatsapp" | "email" }[]) =>
  b.recorder.recordSelfQr({ personId: PERSON, noticeVersion: "v1", personal: { email: EMAIL_ADDR }, ticks }, CTX);

test("composeOptions: a purpose x channel is allowed exactly when composeDraft accepts it, with composeDraft's own reason otherwise", async () => {
  const cases: { name: string; people?: PersonContact[]; saidNo?: boolean; minor?: boolean; withdraw?: boolean }[] = [
    { name: "active with both channels" },
    { name: "no phone on file", people: [{ id: PERSON, status: "active", phoneE164: null, email: EMAIL_ADDR }] },
    { name: "said a clear no", saidNo: true },
    { name: "withdrawn", people: [{ id: PERSON, status: "withdrawn", phoneE164: PHONE, email: EMAIL_ADDR }] },
    { name: "erased", people: [{ id: PERSON, status: "erased", phoneE164: PHONE, email: EMAIL_ADDR }] },
  ];
  for (const c of cases) {
    const b = setup({ ...(c.people ? { people: c.people } : {}), ...(c.saidNo ? { saidNo: true } : {}) });
    await grant(b, [
      { purpose: "follow_up", channel: "whatsapp" },
      { purpose: "follow_up", channel: "email" },
      { purpose: "marketing_email", channel: "email" },
    ]);
    const options = await composeOptions(b.optionDeps, PERSON, CTX);
    assert.ok(options, c.name);
    for (const purpose of PURPOSES) {
      for (const channel of CHANNELS) {
        const o: ComposeChannelOption | undefined = options.purposes.find((p) => p.purpose === purpose)?.channels.find((x) => x.channel === channel);
        const r = await b.compose({ personId: PERSON, purpose, channel, origin: "manual", body: "Hello Asha, thank you for visiting our stall." }, CTX);
        assert.equal(o?.allowed, r.ok, `${c.name}: ${purpose} on ${channel}`);
        assert.equal(o?.reason, r.ok ? null : r.blocked.reason, `${c.name}: ${purpose} on ${channel}`);
      }
    }
  }
});

test("composeOptions: the person's name and own sources; nobody named and no sources after a withdrawal; null for a stranger", async () => {
  const b = setup();
  await grant(b, [{ purpose: "follow_up", channel: "whatsapp" }]);
  const o = await composeOptions(b.optionDeps, PERSON, CTX);
  assert.equal(o?.name, "Asha Rao");
  assert.deepEqual(o?.sources, SOURCES);
  assert.equal(o?.purposes.length, PURPOSES.length);
  assert.deepEqual(o?.purposes.find((p) => p.purpose === "follow_up")?.channels.map((c) => [c.channel, c.allowed]), [["email", false], ["whatsapp", true]]);

  const gone = setup({ people: [{ id: PERSON, status: "withdrawn", phoneE164: PHONE, email: EMAIL_ADDR }] });
  const w = await composeOptions(gone.optionDeps, PERSON, CTX);
  assert.deepEqual([w?.name, w?.sources], [null, []]);
  assert.ok(w?.purposes.every((p) => p.channels.every((c) => c.reason === "withdrawn")));

  assert.equal(await composeOptions(b.optionDeps, "33333333-3333-4333-8333-000000000000", CTX), null, "not in the workspace");
  assert.equal(await composeOptions(b.optionDeps, "not-a-uuid", CTX), null);
  assert.equal(await composeOptions({ ...b.optionDeps, profile: async () => null }, PERSON, CTX), null);
});

test("composeOptions: a gate error reads as no basis, like any doubt", async () => {
  const b = setup();
  const o = await composeOptions({ ...b.optionDeps, gate: { allow: async () => Promise.reject(new Error("db down")) } }, PERSON, CTX);
  assert.ok(o?.purposes.every((p) => p.channels.every((c) => !c.allowed && c.reason === "no_basis")));
});

// ---- The form ----

const FORM = { personId: PERSON, purpose: "follow_up", channel: "email", subject: " Our stall ", body: " Hello Asha, the 40 desks at 2450 each are ready. ", back: COMPOSER_PAGE };

test("parseComposeForm: purpose, channel and text checked; the subject only for email, trimmed", () => {
  assert.deepEqual(parseComposeForm(FORM), {
    ok: true,
    input: { personId: PERSON, purpose: "follow_up", channel: "email", subject: "Our stall", body: "Hello Asha, the 40 desks at 2450 each are ready." },
  });
  const wa = parseComposeForm({ ...FORM, channel: "whatsapp" });
  assert.ok(wa.ok && !("subject" in wa.input), "no subject on WhatsApp");
  for (const [over, code] of [
    [{ personId: "nope" }, "compose_bad_form"],
    [{ purpose: "spam" }, "compose_bad_form"],
    [{ channel: "sms" }, "compose_bad_form"],
    [{ purpose: undefined }, "compose_bad_form"],
    [{ body: "   " }, "compose_empty"],
    [{ body: 7 }, "compose_empty"],
    [{ body: "x".repeat(MAX_COMPOSE_BODY + 1) }, "compose_too_long"],
    [{ subject: "s".repeat(MAX_COMPOSE_SUBJECT + 1) }, "compose_subject_too_long"],
  ] as const) {
    assert.deepEqual(parseComposeForm({ ...FORM, ...over }), { ok: false, code }, JSON.stringify(over).slice(0, 60));
  }
  assert.equal(parseComposeForm({ ...FORM, body: "x".repeat(MAX_COMPOSE_BODY) }).ok, true);
});

test("safeComposeBack: only the desk, the composer page and a person page; anything else is the desk", () => {
  assert.equal(safeComposeBack("/approvals"), "/approvals");
  assert.equal(safeComposeBack("/approvals/compose"), "/approvals/compose");
  assert.equal(safeComposeBack(`/people/${PERSON}`), `/people/${PERSON}`);
  for (const v of ["https://evil.example", "//evil.example/people", "/people/abc", `/people/${PERSON}?x=1`, "/approvals#x", "/admin", "", undefined, 3]) {
    assert.equal(safeComposeBack(v), "/approvals", String(v));
  }
});

test("composeLocation: after a Save the composer page goes on to the desk and a person page stays; errors go back with the person", () => {
  assert.equal(composeLocation(COMPOSER_PAGE, PERSON, { done: "composed" }), "/approvals?done=composed");
  assert.equal(composeLocation("/approvals", PERSON, { done: "composed" }), "/approvals?done=composed");
  assert.equal(composeLocation(`/people/${PERSON}`, PERSON, { done: "composed" }), `/people/${PERSON}?done=composed`);
  assert.equal(composeLocation(COMPOSER_PAGE, PERSON, { error: "compose_no_basis" }), `/approvals/compose?person=${PERSON}&error=compose_no_basis`);
  assert.equal(composeLocation(COMPOSER_PAGE, null, { error: "compose_bad_form" }), "/approvals?error=compose_bad_form");
  assert.equal(composeLocation(`/people/${PERSON}`, PERSON, { error: "compose_empty" }), `/people/${PERSON}?error=compose_empty`);
});

function actionDeps(result: ComposeResult | Error, sources: typeof SOURCES | null = SOURCES) {
  const calls: { input: ComposeDraftInput; ctx: unknown }[] = [];
  const asked: string[] = [];
  return {
    calls,
    asked,
    deps: {
      compose: async (input: ComposeDraftInput, ctx: unknown) => {
        calls.push({ input, ctx });
        if (result instanceof Error) throw result;
        return result;
      },
      ctx: CTX,
      memberId: STAFF,
      sources: async (personId: string) => {
        asked.push(personId);
        return sources;
      },
    },
  };
}

const okDraft = { ok: true as const, draft: { id: "d1" } as never };

test("composeAction: composeDraft with origin manual, the member as actor and the person's sources from the server; 303 to the desk", async () => {
  const a = actionDeps(okDraft);
  const r = await composeAction(a.deps, { ...FORM, sources: [{ id: "x", text: "999" }] } as never);
  assert.deepEqual(r, { location: "/approvals?done=composed", draftId: "d1" });
  assert.deepEqual(a.asked, [PERSON]);
  assert.equal(a.calls.length, 1);
  assert.deepEqual(a.calls[0]?.input, {
    personId: PERSON,
    purpose: "follow_up",
    channel: "email",
    body: "Hello Asha, the 40 desks at 2450 each are ready.",
    subject: "Our stall",
    origin: "manual",
    sources: SOURCES,
    simulated: false,
    actor: STAFF,
  });
  assert.equal(a.calls[0]?.ctx, CTX);
  // From a person page the browser goes back there.
  const p = await composeAction(actionDeps(okDraft).deps, { ...FORM, back: `/people/${PERSON}` });
  assert.equal(p.location, `/people/${PERSON}?done=composed`);
});

test("composeAction: every composeDraft refusal answers its fixed code and words; a bad form never reaches composeDraft", async () => {
  for (const reason of BLOCK_REASONS) {
    for (const channel of ["whatsapp", "email"] as const) {
      const message = reason === "no_channel" ? noChannelMessage(channel) : BLOCK_MESSAGES[reason];
      const r = await composeAction(actionDeps({ ok: false, blocked: { reason, message } }).deps, { ...FORM, channel });
      const code = blockedCode(reason, channel);
      assert.equal(r.error, code);
      assert.equal(r.location, `/approvals/compose?person=${PERSON}&error=${code}`);
      assert.equal(composeErrorMessage(code), message, "the page shows composeDraft's own words");
    }
  }
  const bad = actionDeps(okDraft);
  assert.equal((await composeAction(bad.deps, { ...FORM, purpose: "spam" })).location, `/approvals/compose?person=${PERSON}&error=compose_bad_form`);
  assert.equal((await composeAction(bad.deps, { ...FORM, body: "" })).error, "compose_empty");
  assert.equal(bad.calls.length, 0);
  assert.equal(bad.asked.length, 0);
});

test("composeAction: a person not in the workspace is not found, and a failure is unavailable with its cause kept for the log", async () => {
  const missing = actionDeps(okDraft, null);
  assert.deepEqual(await composeAction(missing.deps, FORM), { location: "/approvals?error=compose_not_found", error: "compose_not_found" });
  assert.equal(missing.calls.length, 0);
  const boom = new Error("pool closed");
  const r = await composeAction(actionDeps(boom).deps, FORM);
  assert.equal(r.location, `/approvals/compose?person=${PERSON}&error=compose_unavailable`);
  assert.equal(r.cause, boom);
});

test("the composer's texts are fixed, plain and pass check:copy; unknown codes show nothing", () => {
  for (const code of Object.keys(COMPOSE_ERRORS)) assert.equal(composeErrorMessage(code), COMPOSE_ERRORS[code as keyof typeof COMPOSE_ERRORS]);
  for (const code of [undefined, "", "constructor", "toString", "<b>x</b>", "no_basis"]) assert.equal(composeErrorMessage(code), null, String(code));
  assert.equal(composeNoticeMessage("composed"), COMPOSE_NOTICES.composed);
  assert.equal(composeNoticeMessage("hasOwnProperty"), null);
  const all = [...Object.values(COMPOSE_ERRORS), ...Object.values(COMPOSE_NOTICES)];
  for (const t of all) assert.ok(!t.includes("!") && t.endsWith("."), t);
  assert.deepEqual(checkText("compose-form.ts", all.join("\n")), []);
  for (const code of Object.keys(COMPOSE_ERRORS)) assert.match(code, /^compose_/, "prefixed, so no code clashes with the desk's or the outcome route's");
});

test("the composer's limits and route match the desk's and the view's", () => {
  assert.equal(MAX_COMPOSE_BODY, MAX_BODY_CHARS);
  assert.equal(MAX_COMPOSE_SUBJECT, MAX_SUBJECT_CHARS);
  assert.equal(COMPOSER_MAX_BODY, MAX_COMPOSE_BODY);
  assert.equal(COMPOSER_MAX_SUBJECT, MAX_COMPOSE_SUBJECT);
  assert.equal(COMPOSER_ACTION, COMPOSE_ROUTE);
});

// ---- The live check ----

test("composeCheckAction: the subject and text against the person's own sources and the Own_Identifiers; reads only", async () => {
  const asked: string[] = [];
  const deps = {
    workspaceId: CTX.workspaceId,
    sources: async (_ws: string, personId: string) => {
      asked.push(personId);
      return personId === PERSON ? SOURCES : null;
    },
    ownIdentifiers: async () => ({ ...NO_OWN, phones: ["+91 99999 01234"] }),
  };
  const ok = await composeCheckAction(deps, { personId: PERSON, body: "The 40 desks at 2450 each. Call 99999 01234." });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  const bad = await composeCheckAction(deps, { personId: PERSON, subject: "Offer for 45 chairs", body: "40 desks" });
  assert.deepEqual(bad, { status: 200, body: { ok: false, missing: ["45"], matched: ["40"], message: "Blocked: these numbers are not in any source: 45. Remove them or confirm them from a source." } });
  assert.deepEqual(await composeCheckAction(deps, { personId: "33333333-3333-4333-8333-000000000000", body: "x" }), {
    status: 404,
    body: { ok: false, error: "not_found", message: PERSON_NOT_FOUND },
  });
  assert.deepEqual(await composeCheckAction(deps, { personId: PERSON, body: 3 }), { status: 400, body: { ok: false, error: "bad_request", message: CHECK_ERRORS.bad_request } });
  // A failed Own_Identifiers read counts as none.
  const noOwn = await composeCheckAction({ ...deps, ownIdentifiers: async () => Promise.reject(new Error("down")) }, { personId: PERSON, body: "Call 9999901234" });
  assert.equal(noOwn.body.ok, false);
  assert.ok(asked.every((p) => p === PERSON || p === "33333333-3333-4333-8333-000000000000"));
});

test("parseComposeCheck and isComposeCheck: a personId picks the composer branch; the desk's draftId JSON does not", () => {
  assert.equal(isComposeCheck({ personId: PERSON, body: "" }), true);
  assert.equal(isComposeCheck({ draftId: PERSON, body: "" }), false);
  for (const v of [null, [], "x", 3]) assert.equal(isComposeCheck(v), false);
  assert.deepEqual(parseComposeCheck({ personId: PERSON.toUpperCase(), body: "hi" }), { personId: PERSON, body: "hi", subject: "" });
  assert.equal(parseComposeCheck({ personId: PERSON, body: "x".repeat(MAX_COMPOSE_BODY + 1) }), null);
  assert.equal(parseComposeCheck({ personId: PERSON, body: "x", subject: "s".repeat(MAX_COMPOSE_SUBJECT + 1) }), null);
  assert.equal(parseComposeCheck({ personId: PERSON, body: "x", subject: 4 }), null);
  assert.equal(parseComposeCheck({ personId: "p1", body: "x" }), null);
});
