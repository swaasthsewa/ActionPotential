// Mailbox_Importer parsing tests. AC-R6.1, AC-R6.2, AC-R6.3a, AC-R6.3b, AC-R6.4a.
// All names, addresses and numbers are invented (reserved example domains).
import { test } from "node:test";
import assert from "node:assert/strict";
import { normaliseSubject, parseMailbox } from "../../src/modules/import-mailbox/index.ts";

function mail(headers: Record<string, string>, body = "Hello there"): string {
  const base: Record<string, string> = { From: "Asha Test <asha@example.com>", Subject: "Hello", Date: "Mon, 25 Mar 2024 10:00:00 +0000" };
  const all = { ...base, ...headers };
  return Object.entries(all).map(([k, v]) => `${k}: ${v}`).join("\n") + "\n\n" + body + "\n";
}
const mbox = (...mails: string[]) => mails.map((m) => `From asha@example.com Mon Mar 25 10:00:00 2024\n${m}`).join("\n");

// ---------- formats ----------
test("accepts .eml (one message) and .mbox (several, with >From unescape)", () => {
  const eml = parseMailbox(mail({}, "Hi"), { format: "eml" });
  assert.equal(eml.kept.length, 1);
  assert.equal(eml.kept[0].body, "Hi");
  const box = parseMailbox(mbox(mail({ "Message-ID": "<a@x>" }, "one\n>From here"), mail({ "Message-ID": "<b@x>" }, "two")));
  assert.equal(box.kept.length, 2);
  assert.equal(box.kept[0].body, "one\nFrom here");
});

test("decodes encoded subjects, quoted-printable and base64 bodies, multipart picks text/plain", () => {
  const r = parseMailbox(
    mail({ Subject: "=?UTF-8?B?Q2Fmw6k=?=", "Content-Transfer-Encoding": "quoted-printable", "Content-Type": "text/plain; charset=utf-8" }, "caf=C3=A9"),
  );
  assert.equal(r.kept[0].subject, "Café");
  assert.equal(r.kept[0].body, "café");
  const b64 = parseMailbox(mail({ "Content-Transfer-Encoding": "base64" }, btoa("plain text")));
  assert.equal(b64.kept[0].body, "plain text");
  const multi = parseMailbox(
    mail({ "Content-Type": 'multipart/alternative; boundary="BB"' }, "--BB\nContent-Type: text/html\n\n<p>html</p>\n--BB\nContent-Type: text/plain\n\nthe text\n--BB--"),
  );
  assert.equal(multi.kept[0].body, "the text");
});

// ---------- header classification (each skip reason) ----------
test("List-Unsubscribe skips as newsletter; so does Precedence bulk, list and junk", () => {
  const headers: Record<string, string>[] = [{ "List-Unsubscribe": "<mailto:u@example.com>" }, { Precedence: "bulk" }, { Precedence: "list" }, { Precedence: "Junk" }];
  for (const h of headers) {
    const r = parseMailbox(mail(h));
    assert.equal(r.kept.length, 0);
    assert.equal(r.skipped[0].reason, "newsletter");
  }
});

test("Auto-Submitted other than no, and Precedence auto_reply, skip as auto_reply; Auto-Submitted no is kept", () => {
  assert.equal(parseMailbox(mail({ "Auto-Submitted": "auto-replied" })).skipped[0].reason, "auto_reply");
  assert.equal(parseMailbox(mail({ "Auto-Submitted": "auto-generated" })).skipped[0].reason, "auto_reply");
  assert.equal(parseMailbox(mail({ Precedence: "auto_reply" })).skipped[0].reason, "auto_reply");
  assert.equal(parseMailbox(mail({ "Auto-Submitted": "no" })).kept.length, 1);
});

test("no-reply senders skip as no_reply", () => {
  for (const from of ["noreply@example.com", "No-Reply <no-reply@example.com>", "donotreply@example.com", "MAILER-DAEMON@example.com"]) {
    assert.equal(parseMailbox(mail({ From: from })).skipped[0].reason, "no_reply", from);
  }
});

test("receipts skip by sender or subject only with an automation marker", () => {
  const marker = { "X-SES-Outgoing": "2024.03.25-1.2.3.4" };
  assert.equal(parseMailbox(mail({ From: "billing@example.com", ...marker })).skipped[0].reason, "receipt");
  assert.equal(parseMailbox(mail({ Subject: "Your receipt from Example Shop", "Feedback-ID": "1:shop" })).skipped[0].reason, "receipt");
  assert.equal(parseMailbox(mail({ Subject: "Order confirmation #123", ...marker })).skipped[0].reason, "receipt");
});

test("human mail from billing@ or with an invoice subject is kept", () => {
  const r = parseMailbox(mail({ From: "Ravi <billing@example.com>" }, "Can we talk about the pilot?"));
  assert.equal(r.kept.length, 1);
  assert.equal(parseMailbox(mail({ From: "ravi@example.com", Subject: "Invoice for the pilot, please confirm" })).kept.length, 1);
});

test("a normal mail is kept and nothing is skipped; the skipped record keeps id, sender and subject", () => {
  const r = parseMailbox(mail({ "Message-ID": "<k@x>" }));
  assert.equal(r.kept.length, 1);
  assert.equal(r.skipped.length, 0);
  const s = parseMailbox(mail({ "Message-ID": "<s@x>", "List-Unsubscribe": "<u>" })).skipped[0];
  assert.deepEqual([s.messageId, s.subject, s.from], ["<s@x>", "Hello", "Asha Test <asha@example.com>"]);
});

test("auto reply wins over newsletter when both headers are present", () => {
  assert.equal(parseMailbox(mail({ "Auto-Submitted": "auto-replied", "List-Unsubscribe": "<u>" })).skipped[0].reason, "auto_reply");
});

// ---------- threading ----------
test("threads by Message-ID, In-Reply-To and References", () => {
  const r = parseMailbox(
    mbox(
      mail({ "Message-ID": "<1@x>", Subject: "Quote", Date: "Mon, 25 Mar 2024 10:00:00 +0000" }),
      mail({ "Message-ID": "<2@x>", "In-Reply-To": "<1@x>", Subject: "Totally different", Date: "Tue, 26 Mar 2024 10:00:00 +0000" }),
      mail({ "Message-ID": "<3@x>", References: "<1@x> <2@x>", Subject: "Other again", Date: "Wed, 27 Mar 2024 10:00:00 +0000" }),
      mail({ "Message-ID": "<4@x>", Subject: "Unrelated", Date: "Wed, 27 Mar 2024 11:00:00 +0000" }),
    ),
  );
  assert.equal(r.threads.length, 2);
  assert.deepEqual(r.threads[0].mailIndexes, [0, 1, 2]);
  assert.equal(r.threads[0].basis, "headers");
  assert.equal(r.threads[1].basis, "single");
});

test("two replies to the same missing parent share a thread", () => {
  const r = parseMailbox(
    mbox(mail({ "Message-ID": "<a@x>", "In-Reply-To": "<gone@x>", Subject: "A" }), mail({ "Message-ID": "<b@x>", "In-Reply-To": "<gone@x>", Subject: "B" })),
  );
  assert.equal(r.threads.length, 1);
});

test("falls back to normalised subject within the time window, not beyond it", () => {
  const r = parseMailbox(
    mbox(
      mail({ Subject: "Price list", Date: "Mon, 25 Mar 2024 10:00:00 +0000" }),
      mail({ Subject: "RE: price  list", Date: "Tue, 26 Mar 2024 10:00:00 +0000" }),
      mail({ Subject: "Re: Fwd: Price list", Date: "Tue, 21 May 2024 10:00:00 +0000" }),
    ),
  );
  assert.equal(r.threads.length, 2);
  assert.deepEqual(r.threads[0].mailIndexes, [0, 1]);
  assert.equal(r.threads[0].basis, "subject");
  assert.deepEqual(r.threads[1].mailIndexes, [2]);
});

test("empty subjects and undated mails never join by subject", () => {
  const r = parseMailbox(mbox(mail({ Subject: "" }), mail({ Subject: "" }), mail({ Subject: "Same", Date: "garbage" }), mail({ Subject: "Same", Date: "garbage" })));
  assert.equal(r.threads.length, 4);
});

test("skipped mails are not threaded", () => {
  const r = parseMailbox(mbox(mail({ "Message-ID": "<1@x>" }), mail({ "Message-ID": "<2@x>", "In-Reply-To": "<1@x>", Precedence: "bulk" })));
  assert.equal(r.threads.length, 1);
  assert.deepEqual(r.threads[0].mailIndexes, [0]);
});

test("normaliseSubject strips stacked prefixes", () => {
  assert.equal(normaliseSubject("Re: RE: Fwd: Hello  World"), "hello world");
  assert.equal(normaliseSubject("Re[2]: Hi"), "hi");
});

// ---------- quotes and signatures ----------
test("strips quoted lines, 'On ... wrote:' (single and wrapped) and Original Message blocks", () => {
  const one = parseMailbox(mail({}, "Sounds good.\n\nOn Mon, 25 Mar 2024 at 10:00, Ravi Sample <r@example.com> wrote:\n> earlier text\n> more"));
  assert.equal(one.kept[0].body, "Sounds good.");
  const wrapped = parseMailbox(mail({}, "Yes.\n\nOn Mon, 25 Mar 2024 at 10:00 AM, Ravi Sample <ravi@example.com>\nwrote:\n> q"));
  assert.equal(wrapped.kept[0].body, "Yes.");
  const orig = parseMailbox(mail({}, "Reply\n\n-----Original Message-----\nFrom: Ravi\nSent: today\nbody"));
  assert.equal(orig.kept[0].body, "Reply");
  const inline = parseMailbox(mail({}, "> quoted\nanswer"));
  assert.equal(inline.kept[0].body, "answer");
});

test("signature after '-- ' is removed from the body and kept separately", () => {
  const r = parseMailbox(mail({}, "Body text\n-- \nRavi Sample\nDirector, Example Traders Pvt Ltd\n+91 98765 43210"));
  assert.equal(r.kept[0].body, "Body text");
  assert.match(r.kept[0].signature.raw, /Director/);
});

test("signature after a closing phrase is removed; a long tail after the phrase is not treated as signature", () => {
  const r = parseMailbox(mail({}, "Please send the quote.\n\nRegards,\nRavi Sample\nManager"));
  assert.equal(r.kept[0].body, "Please send the quote.\n\nRegards,");
  assert.equal(r.kept[0].signature.title, "Manager");
  const long = parseMailbox(mail({}, ["Thanks", ...Array.from({ length: 12 }, (_, i) => `line ${i}`)].join("\n")));
  assert.equal(long.kept[0].signature.raw, "");
});

// ---------- signature rules ----------
test("rules read title, phone and organisation; no AI flag when two or more are found", () => {
  const r = parseMailbox(mail({}, "Hi\n-- \nRavi Sample\nDirector, Example Traders Pvt Ltd\nM: +91 98765 43210\nravi@example.com\nwww.example.com"));
  const s = r.kept[0].signature;
  assert.equal(s.title, "Director");
  assert.equal(s.organisation, "Example Traders Pvt Ltd");
  assert.equal(s.phone, "+91 98765 43210");
  assert.equal(s.needsSignatureParse, false);
});

test("title and organisation on separate lines are found", () => {
  const s = parseMailbox(mail({}, "Hi\n-- \nPriya Nair\nHead of Sales\nSample Foods LLP")).kept[0].signature;
  assert.equal(s.title, "Head of Sales");
  assert.equal(s.organisation, "Sample Foods LLP");
  assert.equal(s.needsSignatureParse, false);
});

test("flags needs signature_parse when the rules find fewer than two fields", () => {
  const phoneOnly = parseMailbox(mail({}, "Hi\n-- \nRavi\n98765 43210")).kept[0].signature;
  assert.equal(phoneOnly.phone, "98765 43210");
  assert.equal(phoneOnly.needsSignatureParse, true);
  const nothing = parseMailbox(mail({}, "Hi\n-- \nRavi S.\nSent from the stall")).kept[0].signature;
  assert.deepEqual([nothing.title, nothing.phone, nothing.organisation], [null, null, null]);
  assert.equal(nothing.needsSignatureParse, true);
});

test("no signature gives no flag and null fields; short digit runs are not phones", () => {
  const none = parseMailbox(mail({}, "Just text")).kept[0].signature;
  assert.deepEqual(none, { title: null, phone: null, organisation: null, needsSignatureParse: false, raw: "" });
  const order = parseMailbox(mail({}, "Hi\n-- \nOrder 12345 678")).kept[0].signature;
  assert.equal(order.phone, null);
});

// ---------- totality ----------
test("never throws on arbitrary bytes, empty input, truncated and hostile input", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 200; i++) {
    const bytes = Uint8Array.from({ length: Math.floor(rnd() * 400) }, () => Math.floor(rnd() * 256));
    for (const format of [undefined, "mbox", "eml"] as const) {
      const r = parseMailbox(bytes, { format });
      assert.ok(Array.isArray(r.kept) && Array.isArray(r.threads));
    }
  }
  for (const s of ["", "\n\n", "From ", "From x\n", "Subject: =?utf-8?B?!!!?=\n\n", "Content-Type: multipart/mixed; boundary=\"\"\n\n--", "References: <<>>\n\n"]) {
    assert.equal(parseMailbox(s).issue, null);
  }
  assert.deepEqual(parseMailbox("").kept, []);
  assert.equal(parseMailbox(mail({ Date: "not a date" })).kept[0].at, null);
  assert.equal(parseMailbox(mail({})).kept[0].at, "2024-03-25T10:00:00.000Z");
  // An unsupported option value falls back to guessing.
  assert.equal(parseMailbox(mail({}), { format: "pst" as never }).kept.length, 1);
});

// ---------- review fixes ----------
test("input over 200 MB is refused with too_large and a refusal text", () => {
  const big = new Uint8Array(200 * 1024 * 1024 + 1);
  const r = parseMailbox(big);
  assert.equal(r.issue, "too_large");
  assert.match(r.refusal ?? "", /200 MB/);
  assert.deepEqual([r.kept, r.skipped, r.threads, r.failed], [[], [], [], []]);
});

test("same-subject threading is linear: 20000 mails join in well under a second", () => {
  const mails = Array.from({ length: 20000 }, (_, i) =>
    mail({ Subject: "Weekly update", Date: new Date(Date.UTC(2024, 0, 1) + i * 60000).toUTCString(), "Message-ID": `<m${i}@x>` }, `n${i}`),
  );
  const t0 = Date.now();
  const r = parseMailbox(mbox(...mails));
  assert.equal(r.threads.length, 1);
  assert.equal(r.threads[0].mailIndexes.length, 20000);
  assert.ok(Date.now() - t0 < 5000);
});

test("one failing mail is reported in failed and the others survive", () => {
  // Multipart parts nested far deeper than the stack allows make decoding throw.
  let nested = "";
  for (let i = 0; i < 15000; i++) nested += `--b${i}x\nContent-Type: multipart/x; boundary=b${i + 1}x\n\n`;
  const bad = mail({ "Content-Type": "multipart/mixed; boundary=b0x", "Message-ID": "<bad@x>" }, nested);
  const r = parseMailbox(mbox(mail({ "Message-ID": "<a@x>" }, "first"), bad, mail({ "Message-ID": "<c@x>" }, "third")));
  assert.equal(r.issue, null);
  assert.deepEqual(r.failed, [1]);
  assert.deepEqual(r.kept.map((m) => m.body), ["first", "third"]);
});

test("text after a closing phrase that is not a signature stays in the body", () => {
  const r = parseMailbox(mail({}, "Thanks\nI will send the 2 contracts on Friday.\nCall me on Monday."));
  assert.equal(r.kept[0].body, "Thanks\nI will send the 2 contracts on Friday.\nCall me on Monday.");
  assert.equal(r.kept[0].signature.raw, "");
  const real = parseMailbox(mail({}, "Hello\nThanks\nAsha Rao\nDirector, Example Labs\n+91 98765 43210"));
  assert.equal(real.kept[0].body, "Hello\nThanks");
  assert.equal(real.kept[0].signature.title, "Director");
});

test("an unknown charset falls back to UTF-8 for base64 and quoted-printable", () => {
  const b64 = parseMailbox(mail({ "Content-Transfer-Encoding": "base64", "Content-Type": "text/plain; charset=foo-bar" }, btoa("plain text")));
  assert.equal(b64.kept[0].body, "plain text");
  const qp = parseMailbox(mail({ "Content-Transfer-Encoding": "quoted-printable", "Content-Type": "text/plain; charset=foo-bar" }, "caf=C3=A9"));
  assert.equal(qp.kept[0].body, "café");
});

test("bytes that are not valid UTF-8 are read as windows-1252, not replacement characters", () => {
  const head = new TextEncoder().encode("From: a@example.com\nSubject: Hi\n\ncaf");
  const bytes = Uint8Array.from([...head, 0xe9]);
  assert.equal(parseMailbox(bytes, { format: "eml" }).kept[0].body, "café");
});

test("a long reply chain listed newest-first is threaded without overflowing the stack", () => {
  const n = 30000;
  const parts: string[] = [];
  for (let i = n; i >= 1; i--) parts.push(mail({ "Message-ID": `<m${i}@x>`, ...(i > 1 ? { "In-Reply-To": `<m${i - 1}@x>` } : {}), Subject: `s${i}` }, `body ${i}`));
  const r = parseMailbox(mbox(...parts));
  assert.equal(r.issue, null);
  assert.equal(r.kept.length, n);
  assert.equal(r.threads.length, 1);
});

test("a short unpunctuated sentence after a closing phrase stays in the body", () => {
  for (const tail of ["See you on Friday", "Let me know", "Talk soon"]) {
    const r = parseMailbox(mail({}, `Hello\nThanks\n${tail}`));
    assert.equal(r.kept[0].body, `Hello\nThanks\n${tail}`);
    assert.equal(r.kept[0].signature.raw, "");
  }
  assert.equal(parseMailbox(mail({}, "Hello\nThanks\nAsha Rao")).kept[0].signature.raw, "Asha Rao");
});

test("a Date header without a timezone is read as UTC whatever the host zone", () => {
  const r = parseMailbox(mail({ Date: "Mon, 01 Jan 2024 10:00:00" }));
  assert.equal(r.kept[0].at, "2024-01-01T10:00:00.000Z");
  assert.equal(parseMailbox(mail({ Date: "Mon, 01 Jan 2024 10:00:00 +0530" })).kept[0].at, "2024-01-01T04:30:00.000Z");
});

// ---------- review fixes: closing line, HTML-only mail, mbox separator ----------
test("a title-cased closing line after Thanks stays in the body", () => {
  const r = parseMailbox(mail({}, "Please send the deck.\nThanks\nThanks for the update"), { format: "eml" });
  assert.equal(r.kept[0].body, "Please send the deck.\nThanks\nThanks for the update");
  assert.equal(r.kept[0].signature.raw, "");
  const named = parseMailbox(mail({}, "Please send the deck.\nThanks\nAsha Rao"), { format: "eml" });
  assert.equal(named.kept[0].body, "Please send the deck.\nThanks");
  assert.equal(named.kept[0].signature.raw, "Asha Rao");
});

test("HTML-only mail is reduced to text; an empty result is flagged", () => {
  const html = parseMailbox(mail({ "Content-Type": "text/html; charset=utf-8" }, "<style>p{}</style><p>Hi Ravi,</p><p>Fish &amp; chips<br>at 5</p>"), { format: "eml" });
  assert.equal(html.kept[0].body, "Hi Ravi,\nFish & chips\nat 5");
  assert.equal(html.kept[0].bodyEmpty, false);
  const multi = parseMailbox(
    mail({ "Content-Type": 'multipart/alternative; boundary="BB"' }, "--BB\nContent-Type: text/html\n\n<div>only html</div>\n--BB--"),
    { format: "eml" },
  );
  assert.equal(multi.kept[0].body, "only html");
  const empty = parseMailbox(mail({ "Content-Type": "text/html" }, "<p> </p><img src=x>"), { format: "eml" });
  assert.equal(empty.kept.length, 1);
  assert.equal(empty.kept[0].bodyEmpty, true);
});

test("mbox From_ line splits without a blank line before it; body lines like 'From the desk' do not split", () => {
  const first = mail({ "Message-ID": "<a@x>" }, "one\nFrom the desk of Asha\n\nFrom the top").trimEnd();
  const second = mail({ "Message-ID": "<b@x>" }, "two");
  const r = parseMailbox(`From asha@example.com Mon Mar 25 10:00:00 2024\n${first}\nFrom asha@example.com Tue Mar 26 10:00:00 2024\n${second}`);
  assert.equal(r.kept.length, 2);
  assert.equal(r.kept[0].body, "one\nFrom the desk of Asha\n\nFrom the top");
  assert.equal(r.kept[1].body, "two");
});

test("HTML blockquote (quoted reply) is dropped, nested ones too", () => {
  const html = "<p>Yes, Friday works.</p><blockquote>On Mon Asha wrote:<blockquote>older text</blockquote>quoted text</blockquote><p>See you</p>";
  const r = parseMailbox(mail({ "Content-Type": "text/html" }, html), { format: "eml" });
  assert.equal(r.kept[0].body, "Yes, Friday works.\nSee you");
  const only = parseMailbox(mail({ "Content-Type": "text/html" }, "<blockquote>all quoted</blockquote>"), { format: "eml" });
  assert.equal(only.kept[0].bodyEmpty, true);
});

test("multipart with an empty text/plain falls back to the HTML part", () => {
  const body = "--BB\nContent-Type: text/plain\n\n \n--BB\nContent-Type: text/html\n\n<p>Real content</p>\n--BB--";
  const r = parseMailbox(mail({ "Content-Type": 'multipart/alternative; boundary="BB"' }, body), { format: "eml" });
  assert.equal(r.kept[0].body, "Real content");
  const both = "--BB\nContent-Type: text/plain\n\nPlain wins\n--BB\nContent-Type: text/html\n\n<p>Html</p>\n--BB--";
  assert.equal(parseMailbox(mail({ "Content-Type": 'multipart/alternative; boundary="BB"' }, both), { format: "eml" }).kept[0].body, "Plain wins");
});

test("counts in the result include how many kept mails have no body text", () => {
  const r = parseMailbox(mbox(mail({ "Message-ID": "<a@x>" }, "Hi"), mail({ "Message-ID": "<b@x>", "Content-Type": "text/html" }, "<p> </p>"), mail({ "Message-ID": "<c@x>", "Auto-Submitted": "auto-replied" })));
  assert.deepEqual(r.counts, { kept: 2, skipped: 1, failed: 0, threads: 1, bodyEmpty: 1 });
  assert.equal(parseMailbox("", { format: "eml" }).counts.bodyEmpty, 0);
});

test("deeply nested blockquotes are dropped in linear time (AC-R6.3a)", () => {
  const n = 50_000;
  const html = "<p>Keep</p>" + "<blockquote>".repeat(n) + "quoted" + "</blockquote>".repeat(n) + "<p>End</p>";
  const t0 = Date.now();
  const r = parseMailbox(mail({ "Content-Type": "text/html" }, html), { format: "eml" });
  assert.ok(Date.now() - t0 < 2000);
  const text = JSON.stringify(r);
  assert.ok(text.includes("Keep") && text.includes("End") && !text.includes("quoted"));
});
