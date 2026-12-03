// CR2-R19.1 (W2-B4): the manual composer's view logic (src/views/composer.ts). Only the purposes the person has a basis for are
// enabled, each disabled one with its reason; the channel follows the purpose; the live check's request and answer; Save is
// disabled while a number is in no source. The view stays browser safe (no runtime import of the drafts module).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CHECK_DEBOUNCE_MS,
  COMPOSER_CHANNELS,
  EMPTY_LINE,
  UNAVAILABLE_LINE,
  channelReason,
  channelsFor,
  checkPayload,
  composerView,
  purposeReason,
  readCheckAnswer,
  saveState,
  selectChannel,
  selectPurpose,
  selectionAllowed,
  type ComposerView,
} from "../../src/views/composer.ts";
import { CHANNEL_LABELS, PURPOSE_LABELS } from "../../src/views/approvals.ts";
import { CHECK_ERRORS } from "../../src/views/draft-number-check-client.ts";
import type { ComposeOptions, ComposePurposeOption } from "../../src/modules/drafts/compose-options.ts";
import type { BlockReason } from "../../src/modules/drafts/contracts.ts";
import { PURPOSES } from "../../src/modules/drafts/index.ts";
import { checkText } from "../../scripts/check-copy.ts";

const PERSON = "33333333-3333-4333-8333-333333333333";
const LABELS = { purposes: PURPOSE_LABELS, channels: CHANNEL_LABELS };

type Pair = [allowed: boolean, reason?: BlockReason];
/** whatsapp and email answers per purpose; purposes not given are refused for no basis on both. */
function options(answers: Partial<Record<string, { whatsapp: Pair; email: Pair }>>, name: string | null = "Kabir Mehta"): ComposeOptions {
  const purposes: ComposePurposeOption[] = PURPOSES.map((purpose) => {
    const a = answers[purpose] ?? { whatsapp: [false, "no_basis"], email: [false, "no_basis"] };
    return {
      purpose,
      channels: (["email", "whatsapp"] as const).map((channel) => ({ channel, allowed: a[channel][0], reason: a[channel][0] ? null : (a[channel][1] ?? "no_basis") })),
    };
  });
  return { personId: PERSON, name, purposes, sources: [] };
}

const kabir = () =>
  composerView(
    options({
      follow_up: { whatsapp: [true], email: [true] },
      marketing_email: { whatsapp: [false, "no_basis"], email: [true] },
      event_updates: { whatsapp: [false, "no_channel"], email: [false, "no_basis"] },
    }),
    LABELS,
    "/approvals/compose",
  ) as ComposerView;

test("only the purposes with a basis are enabled; each disabled one says why, and the counts are in the sentence", () => {
  const v = kabir();
  assert.equal(v.heading, "Write a message to Kabir Mehta");
  assert.equal(v.sentence, "2 of 5 kinds of message are open for them, because they agreed to those. Each closed one says why.");
  assert.equal(v.canCompose, true);
  assert.deepEqual(
    v.purposes.map((p) => [p.label, p.enabled, p.reason]),
    [
      ["Follow-up", true, null],
      ["Marketing email", true, null],
      ["Marketing on WhatsApp", false, "They have not agreed to this kind of message."],
      ["Event updates", false, "There is no WhatsApp number on file for them. They have not agreed to this on email."],
      ["Admissions updates", false, "They have not agreed to this kind of message."],
    ],
  );
  // Channels in the composer's order, WhatsApp first, each refused one with its reason.
  assert.deepEqual(
    channelsFor(v, "marketing_email").map((c) => [c.label, c.enabled, c.reason]),
    [
      ["WhatsApp", false, "They have not agreed to this on WhatsApp."],
      ["Email", true, null],
    ],
  );
  assert.deepEqual(COMPOSER_CHANNELS, ["whatsapp", "email"]);
  assert.deepEqual(v.initial, { purpose: "follow_up", channel: "whatsapp" });
  assert.deepEqual([v.action, v.back, v.maxBody, v.maxSubject], ["/api/drafts/compose", "/approvals/compose", 5000, 200]);
});

test("the first choice: follow-up when open, else the first open purpose on its first open channel; none when nothing is open", () => {
  const noFollowUp = composerView(options({ marketing_email: { whatsapp: [false], email: [true] } }), LABELS, "/approvals") as ComposerView;
  assert.deepEqual(noFollowUp.initial, { purpose: "marketing_email", channel: "email" });
  const closed = composerView(options({}, null), LABELS, "/approvals") as ComposerView;
  assert.equal(closed.canCompose, false);
  assert.equal(closed.initial, null);
  assert.equal(closed.heading, "Write a message");
  assert.equal(closed.sentence, "No message can be drafted for them. They have not agreed to this kind of message.");
  assert.equal(composerView(null, LABELS, "/approvals"), null);
});

test("reasons for every refusal composeDraft can give before the text exists, in plain words", () => {
  const same = (r: BlockReason) => purposeReason([{ channel: "email", allowed: false, reason: r }, { channel: "whatsapp", allowed: false, reason: r }]);
  assert.equal(same("withdrawn"), "They withdrew their consent for this kind of message.");
  assert.equal(same("minor"), "They are marked as under 18. Only a follow-up their guardian agreed to is allowed.");
  assert.equal(same("clear_no"), "They said a clear no, so no message can be drafted.");
  assert.equal(same("no_channel"), "There is no WhatsApp number or email address on file for them.");
  assert.equal(same("no_basis"), "They have not agreed to this kind of message.");
  assert.equal(purposeReason([{ channel: "email", allowed: true, reason: null }, { channel: "whatsapp", allowed: false, reason: "no_basis" }]), null, "open on one channel");
  assert.equal(channelReason("no_channel", "email"), "There is no email address on file for them.");
  assert.equal(channelReason("no_basis", "email"), "They have not agreed to this on email.");
  assert.equal(channelReason("budget", "email"), "This kind of message cannot be drafted right now.");
  const all = (["no_basis", "withdrawn", "minor", "no_channel", "clear_no", "budget"] as BlockReason[]).flatMap((r) => [same(r) ?? "", channelReason(r, "whatsapp"), channelReason(r, "email")]);
  assert.deepEqual(checkText("composer.ts", [...all, kabir().sentence].join("\n")), []);
  for (const t of all) assert.ok(!t.includes("!") && t.endsWith("."), t);
});

test("choosing a purpose keeps the channel when it is open for it, else moves to its first open one; a closed purpose is refused", () => {
  const v = kabir();
  const start = { purpose: "follow_up" as const, channel: "whatsapp" as const };
  assert.deepEqual(selectPurpose(v, start, "marketing_email"), { purpose: "marketing_email", channel: "email" });
  assert.deepEqual(selectPurpose(v, { purpose: "follow_up", channel: "email" }, "marketing_email"), { purpose: "marketing_email", channel: "email" });
  assert.deepEqual(selectPurpose(v, start, "event_updates"), start, "a disabled purpose cannot be chosen");
  assert.deepEqual(selectPurpose(v, start, "nope" as never), start);
  assert.deepEqual(selectChannel(v, start, "email"), { purpose: "follow_up", channel: "email" });
  const marketing = { purpose: "marketing_email" as const, channel: "email" as const };
  assert.deepEqual(selectChannel(v, marketing, "whatsapp"), marketing, "a refused channel cannot be chosen");
  assert.equal(selectionAllowed(v, marketing), true);
  assert.equal(selectionAllowed(v, { purpose: "marketing_email", channel: "whatsapp" }), false);
  assert.equal(selectionAllowed(v, null), false);
});

test("the live check: the subject goes with email only; answers become the line, and only a well-formed 200 can block", () => {
  assert.equal(CHECK_DEBOUNCE_MS, 400);
  assert.deepEqual(checkPayload(PERSON, { purpose: "follow_up", channel: "email" }, "Desks", "40 desks"), { personId: PERSON, body: "40 desks", subject: "Desks" });
  assert.deepEqual(checkPayload(PERSON, { purpose: "follow_up", channel: "email" }, "  ", "40 desks"), { personId: PERSON, body: "40 desks" });
  assert.deepEqual(checkPayload(PERSON, { purpose: "follow_up", channel: "whatsapp" }, "Desks", "40 desks"), { personId: PERSON, body: "40 desks" });

  const blocked = readCheckAnswer(200, { ok: false, missing: ["45"], matched: [], message: "Blocked: these numbers are not in any source: 45." });
  assert.deepEqual(blocked, { ok: false, tone: "coral", message: "Blocked: these numbers are not in any source: 45." });
  assert.deepEqual(readCheckAnswer(200, { ok: true, missing: [], matched: [], message: "fine" }), { ok: true, tone: "leaf", message: "fine" });
  assert.deepEqual(readCheckAnswer(429, { ok: false, error: "rate_limited" }), { ok: true, tone: "leaf", message: CHECK_ERRORS.rate_limited, pending: true });
  for (const [status, json] of [[200, { ok: false, message: "no list" }], [200, null], [200, "<html>"], [401, { ok: false, missing: [], message: "x" }], [503, {}]] as const) {
    const l = readCheckAnswer(status, json);
    assert.deepEqual([l.ok, l.pending, l.message], [true, true, CHECK_ERRORS.unavailable], `${status} ${JSON.stringify(json)}`);
  }
  assert.deepEqual([UNAVAILABLE_LINE.ok, UNAVAILABLE_LINE.pending], [true, true]);
  assert.deepEqual(EMPTY_LINE, { ok: true, tone: "leaf", message: "" });
});

test("Save is disabled while a number is in no source or the choice is not allowed, with the reason", () => {
  const v = kabir();
  const sel = { purpose: "follow_up" as const, channel: "whatsapp" as const };
  assert.deepEqual(saveState(v, sel, EMPTY_LINE), { disabled: false, reason: null });
  assert.deepEqual(saveState(v, sel, { ok: false, tone: "coral", message: "Blocked: 45" }), { disabled: true, reason: "Blocked: 45" });
  assert.deepEqual(saveState(v, sel, UNAVAILABLE_LINE), { disabled: false, reason: null }, "an unanswered check does not block; the server checks on Save");
  assert.equal(saveState(v, { purpose: "event_updates", channel: "email" }, EMPTY_LINE).disabled, true);
  assert.equal(saveState({ ...v, canCompose: false }, sel, EMPTY_LINE).disabled, true);
});

test("the view and the island stay browser safe: no runtime import of the drafts module or node built-ins", () => {
  for (const file of ["src/views/composer.ts", "components/approvals/composer.tsx"]) {
    const src = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    const runtime = [...src.matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
    for (const spec of runtime) assert.ok(spec === "react" || /composer\.ts$|draft-number-check-client\.ts$/.test(spec ?? ""), `${file} imports ${spec}`);
  }
});
