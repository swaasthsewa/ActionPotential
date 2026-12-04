// The showcase playground's rules and island (CR-01 task 37.5): CR1-R28.1 to CR1-R28.4, CR1-P6, OD-L = B, Addendum 15.14 D1
// "Playground". The three presets, amounts, promises, names, every withdrawal and minor cue, HTML and script input, the cover
// of the server's clear-no and price rules, and a module graph with no network call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { PlaygroundPreset } from "../../components/showcase/types.ts";
import {
  amountsIn,
  CLEAR_NO_RULES,
  GATE_BADGES,
  minorCue,
  PLAYGROUND_MAX_CHARS,
  playgroundView,
  runPlayground,
  withdrawalCue,
} from "../../src/platform/simulators/playground-rules.ts";
import { simulateExtract } from "../../src/platform/simulators/extract-rules.ts";
import { isClearNo } from "../../src/modules/revival/index.ts";
import { rel } from "./posix-path.ts";

const ROOT = join(import.meta.dirname, "..", "..");

/** The three presets of D1, in the shapes the sample data uses (an Android WhatsApp export, a mail thread, a booth form). */
const PRESETS: PlaygroundPreset[] = [
  {
    id: "hinglish",
    label: "Hinglish WhatsApp + ₹ price",
    text: [
      "12/03/2026, 10:41 - Meera Kapoor: Namaste Anil ji, 40 sets ka rate kya hoga?",
      "12/03/2026, 10:45 - Anil Sharma: Meera ji, ₹1,850 per set. 40 sets ka total ₹74,000 hoga.",
      "12/03/2026, 10:52 - Meera Kapoor: Theek hai. Principal se baat karke Friday tak confirm karti hoon.",
    ].join("\n"),
  },
  {
    id: "email",
    label: "Industrial machinery .eml thread",
    text: [
      "From: Rajesh Iyer <rajesh.iyer@precision-tools.example.com>",
      "To: Anil Sharma <anil@sharma-traders.example.com>",
      "Subject: Re: CNC lathe quotation",
      "",
      "Hi Anil,",
      "Thanks for the quote of Rs 4.5 lakh for the CNC lathe. Please share the spec sheet and the AMC terms by Friday.",
      "Regards,",
      "Rajesh",
    ].join("\n"),
  },
  {
    id: "minor",
    label: "College fair minor (under 18, guardian gate)",
    text: ["College fair, Pune · stall 14", "- Name: Aarav Gupta", "- Age: 16", "- Class 11, Science", "Interested in the robotics course. His guardian will call next week."].join("\n"),
  },
];
const preset = (id: PlaygroundPreset["id"]): string => PRESETS.find((p) => p.id === id)?.text ?? "";

test("preset 1, Hinglish WhatsApp: the person, the ₹ price as typed, the Hinglish promise, consent valid (CR1-R28.1, CR1-R28.2)", () => {
  const r = runPlayground(preset("hinglish"));
  assert.equal(r.person, "Meera Kapoor");
  assert.equal(r.amount, "₹1,850 per set");
  assert.equal(r.promise, "Principal se baat karke Friday tak confirm karti hoon");
  assert.equal(r.gate, "valid");
  assert.equal(r.cue, null);
  assert.equal(r.outcome, "Consent valid: no withdrawal, clear no or minor cue in the text, so a draft can wait for your approval.");
  const v = playgroundView(r);
  assert.deepEqual(v.badge, { label: "Consent valid · draft ready for approval", tone: "leaf" });
  assert.equal(v.amountFound, true);
});

test("preset 2, machinery mail thread: the From name without the address, the lakh amount, the share-by-Friday step", () => {
  const r = runPlayground(preset("email"));
  assert.equal(r.person, "Rajesh Iyer");
  assert.equal(r.amount, "Rs 4.5 lakh", "'for the CNC lathe' is not part of the amount");
  assert.equal(r.promise, "Please share the spec sheet and the AMC terms by Friday");
  assert.equal(r.gate, "valid");
});

test("preset 3, college fair minor: the Name field, held for a guardian receipt, no amount", () => {
  const r = runPlayground(preset("minor"));
  assert.equal(r.person, "Aarav Gupta");
  assert.equal(r.gate, "minor");
  assert.equal(r.cue, "Age: 16");
  assert.equal(r.outcome, "Held: the text mentions “Age: 16”, so nothing is drafted until a guardian's receipt is recorded.");
  assert.equal(r.amount, null);
  const v = playgroundView(r);
  assert.deepEqual(v.badge, { label: "Held: under 18, needs a guardian receipt", tone: "sun" });
  assert.equal(v.amount, "None quoted");
  assert.equal(v.amountFound, false);
  assert.equal(v.next, "will call next week", "the extract rules' promise words");
});

test("the presets in the built Sample_Data give the outcome each one stands for", { skip: !existsSync(join(ROOT, "generated", "sample-data.json")) && "generated/sample-data.json is not built" }, () => {
  const data = JSON.parse(readFileSync(join(ROOT, "generated", "sample-data.json"), "utf8")) as { presets: PlaygroundPreset[] };
  const byId = new Map(data.presets.map((p) => [p.id, runPlayground(p.text)]));
  assert.deepEqual([...byId.keys()].sort(), ["email", "hinglish", "minor"]);
  const hinglish = byId.get("hinglish");
  assert.equal(hinglish?.gate, "valid");
  assert.match(hinglish?.amount ?? "", /^₹/, "the Hinglish preset quotes a ₹ price");
  assert.ok(hinglish?.person && hinglish.promise);
  const email = byId.get("email");
  assert.equal(email?.gate, "valid");
  assert.ok(email?.person && email.amount && email.promise);
  assert.equal(byId.get("minor")?.gate, "minor");
  assert.ok(byId.get("minor")?.person);
});

test("amounts: ₹, Rs, INR, USD, $, L, lakh, lac, crore, cr, k and /-, kept exactly as typed", () => {
  const cases: [string, string | null][] = [
    ["Rate is ₹1,850 per set", "₹1,850 per set"],
    ["₹ 74,000 total", "₹ 74,000"],
    ["Total Rs. 2,40,000/- only", "Rs. 2,40,000/-"],
    ["Rs4500 final", "Rs4500"],
    ["INR 12,00,000 for 2 machines", "INR 12,00,000 for 2 machines"],
    ["Budget ₹4.5L max", "₹4.5L"],
    ["around 12 lakh", "12 lakh"],
    ["about 3 lakhs", "3 lakhs"],
    ["2.5 lac ka order", "2.5 lac"],
    ["deal of 1.2 crore", "1.2 crore"],
    ["Rs 2 cr ka project", "Rs 2 cr"],
    ["4.5L tak chalega", "4.5L"],
    ["₹45k advance", "₹45k"],
    ["USD 12,000 per unit", "USD 12,000 per unit"],
    ["$300 for 2 units", "$300 for 2 units"],
    ["Fill 5 l of oil", null],
    ["40 sets chahiye", null],
    ["Call me at 10:30", null],
    ["Mrs 5 Gupta", null],
    ["2 hrs 5 min", null],
  ];
  for (const [text, want] of cases) assert.equal(runPlayground(text).amount, want, text);
  assert.deepEqual(amountsIn("₹1,850 per set and 12 L, then Rs 2 cr"), ["₹1,850 per set", "12 L", "Rs 2 cr"]);
});

test("the playground finds every price the server's extract rules find (the same rules, bundled for the browser)", () => {
  const lines = [
    "Meera: Rate ₹1,850 per set hai",
    "Rajesh: Quote was Rs 4.5 lakh for 1 machine",
    "Rs. 2,40,000 for 40 sets",
    "INR 12,00,000 total",
    "USD 3,000 per unit",
    "₹ 74,000 final",
    "Rs 2 crore project",
    "$450 per month",
    "₹45k advance",
  ];
  for (const line of lines) {
    const ruled = simulateExtract(`[source s1]\n${line}`).facts.filter((f) => f.kind === "price").map((f) => f.value);
    assert.ok(ruled.length > 0, `the server rule finds a price in "${line}"`);
    const ours = amountsIn(line);
    for (const p of ruled) {
      const core = /^(?:₹|Rs\.?|INR|USD|\$)\s?\d[\d,]*(?:\.\d+)?/i.exec(p)?.[0] ?? p;
      assert.ok(ours.some((a) => a.startsWith(core)), `"${p}" in "${line}": got ${JSON.stringify(ours)}`);
    }
  }
});

test("promises and next steps: extract-rule promises first, then a deadline, then a share or send request", () => {
  const cases: [string, string | null][] = [
    ["Rajesh: I will share the revised quote by Friday.", "I will share the revised quote by Friday"],
    ["You: We'll send the brochure tomorrow", "We'll send the brochure tomorrow"],
    ["Meera: Main kal tak sample set bhej dunga", "Main kal tak sample set bhej dunga"],
    ["Revised quote by Friday please", "Revised quote by Friday"],
    ["Order confirm before next week", "Order confirm before next week"],
    ["Rs 4.5 lakh, share the spec sheet by Friday", "share the spec sheet by Friday"],
    ["Final ₹4.5L by Friday", "Final ₹4.5L by Friday"],
    ["Quote 2.5 lac Friday tak final", "Quote 2.5 lac Friday tak final"],
    ["Please share the spec sheet", "share the spec sheet"],
    ["Can you send the catalogue and price list?", "send the catalogue and price list"],
    ["Rajesh: I’ll call you on Monday", "I'll call you on Monday"],
    ["Thanks for visiting the stall", null],
    ["", null],
  ];
  for (const [text, want] of cases) assert.equal(runPlayground(text).promise, want, text);
  assert.equal(playgroundView(runPlayground("Thanks for visiting")).next, "Review the thread");
  // A long promise stays short enough for the card.
  const long = runPlayground(`I will share ${"the full machine spec ".repeat(10)}`).promise ?? "";
  assert.ok(long.startsWith("I will share the full machine spec") && long.length <= 121, long);
});

test("the person: a Name, Visitor or Student field, then a From header, then the first chat author who is not You", () => {
  const cases: [string, string | null][] = [
    ["- Name: Aarav Gupta\nFrom: Office <office@school.example.com>", "Aarav Gupta"],
    ["Visitor: Sunita Verma (Class 12)", "Sunita Verma"],
    ["• Student name: Kabir Rao", "Kabir Rao"],
    ['From: "Rajesh Iyer" <rajesh@tools.example.com>', "Rajesh Iyer"],
    ["From: rajesh@tools.example.com", "rajesh@tools.example.com"],
    ["From: <rajesh@tools.example.com>", "rajesh@tools.example.com"],
    ["12/03/2026, 10:41 - You: Hello\n12/03/2026, 10:42 - Meera Kapoor: Namaste", "Meera Kapoor"],
    ["[12/03/2026, 10:41] Priya Nair: Rate kya hai?", "Priya Nair"],
    ["12/03/26, 9:05 pm - +91 99999 01010: Hello", "+91 99999 01010"],
    ["Meera: Rate kya hai?", "Meera"],
    ["You: hello\nMe: hello again", null],
    ["Subject: Re: quote\nDate: Mon, 12 Mar 2026", null],
    ["Thanks for the quote", null],
  ];
  for (const [text, want] of cases) assert.equal(runPlayground(text).person, want, text);
  assert.equal(playgroundView(runPlayground("hello")).person, "No name found");
});

test("withdrawn: withdraw, stop, do not contact, not interested, nahi chahiye and band karo block, with the words quoted", () => {
  const blocked: [string, string][] = [
    ["Meera: I withdraw my consent", "withdraw"],
    ["Meera: Please withdraw my number", "withdraw"],
    ["Meera: STOP", "STOP"],
    ["Meera: Please stop.", "Please stop"],
    ["Rajesh: Please stop messaging me", "Please stop messaging"],
    ["Rajesh: Do not contact me again", "Do not contact"],
    ["Rajesh: Not interested, thanks", "Not interested"],
    ["Meera: Abhi nahi chahiye", "nahi chahiye"],
    ["Meera: Message band karo", "Message band karo"],
    ["Meera: Ye sab band kar do", "band kar do"],
    ["Meera: Unsubscribe me", "Unsubscribe me"],
    ["Meera: We decided to go with another supplier", "We decided to go with another"],
    ["Meera: mat bhejo", "mat bhejo"],
  ];
  for (const [text, cue] of blocked) {
    const r = runPlayground(text);
    assert.equal(r.gate, "withdrawn", text);
    assert.equal(r.cue, cue, text);
    assert.equal(r.outcome, `Blocked: the text says “${cue}”, so nothing is drafted and any waiting draft stays blocked.`);
    assert.deepEqual(playgroundView(r).badge, { label: "Blocked: withdrawn or clear no", tone: "coral" });
  }
  for (const text of ["Meera: The non-stop press is ₹4L", "Meera: Bus stop ke paas stall hai", "Meera: Stop by our stall on Friday?", "Meera: Interested in 40 sets"]) {
    assert.equal(runPlayground(text).gate, "valid", text);
  }
});

test("the user's own lines never decide the gate, and a withdrawal wins over a minor cue", () => {
  assert.equal(runPlayground("You: Tell me if you are not interested.\nMeera: Send the price").gate, "valid");
  assert.equal(runPlayground("12/03/2026, 10:41 - You: Please stop by on Friday").gate, "valid");
  assert.equal(runPlayground("- Name: Aarav Gupta\n- Age: 16\nAarav: Not interested").gate, "withdrawn");
});

test("minor: an age under 18, Class 9 to 12, 11th class, a guardian or 'under 18' holds; adults and bolt grades do not", () => {
  const held: [string, string][] = [
    ["- Age: 16", "Age: 16"],
    ["Aged 15, wants the course", "Aged 15"],
    ["He is 17 years old", "17 years old"],
    ["Main 16 saal ka hoon", "16 saal ka"],
    ["Class 9 student", "Class 9"],
    ["class 12 science", "class 12"],
    ["Std. 10", "Std. 10"],
    ["Class: 12 (Science)", "Class: 12"],
    ["Class XI commerce", "Class XI"],
    ["11th class mein hai", "11th class"],
    ["Guardian will sign", "Guardian"],
    ["Visitor is under 18", "under 18"],
  ];
  for (const [text, cue] of held) {
    const r = runPlayground(text);
    assert.equal(r.gate, "minor", text);
    assert.equal(r.cue, cue, text);
  }
  for (const text of ["- Age: 18", "Age 45, owner", "2 years warranty", "Grade 12.9 bolts, 500 pcs", "Class 8 student", "10 sets at ₹1,850"]) {
    assert.equal(runPlayground(text).gate, "valid", text);
  }
  // Fixed rules cannot tell a machine's age from a person's; the gate errs towards holding, the safe side.
  assert.equal(runPlayground("We have 12 years old machines").gate, "minor");
  assert.equal(minorCue("Age: 0"), "Age: 0");
  assert.equal(minorCue("Age: 30"), null);
});

test("the playground keeps every clear-no rule of the revival engine, and agrees with isClearNo on a corpus", () => {
  const src = readFileSync(join(ROOT, "src", "modules", "revival", "index.ts"), "utf8");
  const block = /const CLEAR_NO = \[([\s\S]*?)\];/.exec(src)?.[1] ?? "";
  const server = [...block.matchAll(/^\s*\/(.+)\/([a-z]*),?\s*$/gm)].map((m) => `/${m[1]}/${m[2]}`);
  assert.ok(server.length >= 9, "the server list was read");
  const ours = new Set(CLEAR_NO_RULES.map(String));
  for (const r of server) assert.ok(ours.has(r), `missing clear-no rule ${r}`);
  const corpus = [
    "Not interested, thanks",
    "No thank you",
    "no, thanks",
    "Please stop messaging me",
    "Don't contact me",
    "Remove me from your list",
    "unsubscribe me",
    "We have decided to go with another vendor",
    "We're not going ahead",
    "Abhi nahi chahiye",
    "Zarurat nahi hai",
    "mat bhejiye",
    "Interested, send the price",
    "Thanks for the quote",
    "Kal call karna",
  ];
  for (const s of corpus) {
    if (isClearNo(s)) assert.notEqual(withdrawalCue(s), null, `the server reads "${s}" as a clear no`);
  }
  assert.ok(corpus.filter(isClearNo).length >= 12);
});

test("HTML and script input stays text: nothing in it is read as a name, and every value is a plain string (CR1-P6, CR1-R28.4)", () => {
  const evil = "<img src=x onerror=alert(1)>";
  const r = runPlayground(evil);
  assert.deepEqual(r, { person: null, amount: null, promise: null, gate: "valid", cue: null, outcome: "Consent valid: no withdrawal, clear no or minor cue in the text, so a draft can wait for your approval." });
  for (const text of [
    "<script>alert(1)</script>",
    "- Name: <script>alert(1)</script>",
    "From: <img src=x onerror=alert(1)>",
    'Visitor: <a href="javascript:alert(1)">x</a>',
    "<b>Meera</b>: <i>₹500</i>",
    "<svg onload=alert(1)>: hi",
  ]) {
    const out = runPlayground(text);
    for (const v of [out.person, out.amount, out.promise, out.cue, out.outcome]) {
      assert.ok(v === null || typeof v === "string", text);
    }
    assert.ok(out.person === null || !/[<>]/.test(out.person), `${text}: person ${out.person}`);
  }
  assert.equal(runPlayground("- Name: <script>alert(1)</script>").person, null);
  assert.equal(runPlayground("<b>Meera</b>: <i>₹500</i>").amount, "₹500");
  // Words typed around a cue come back as typed, for React to escape: the outcome is text, never markup to insert.
  const quoted = runPlayground("Meera: <i>not interested</i>");
  assert.equal(quoted.gate, "withdrawn");
  assert.equal(quoted.cue, "not interested");
});

test("odd input: empty, whitespace, a non-string, a huge paste; the same text always gives the same answer, quickly", () => {
  for (const t of ["", "   \n\n  ", undefined as unknown as string, 42 as unknown as string]) {
    const r = runPlayground(t);
    assert.equal(r.gate, "valid");
    assert.equal(r.person, null);
  }
  const huge = `${"a".repeat(PLAYGROUND_MAX_CHARS)}\nMeera: nahi chahiye`;
  assert.equal(runPlayground(huge).gate, "valid", "text past the limit is not read");
  assert.deepEqual(runPlayground(preset("email")), runPlayground(preset("email")));
  // Patterns that could backtrack badly get long runs of what they look for; each run stays well under a frame budget.
  const nasty = ["1,".repeat(2400), "by ".repeat(1600), `${"Meera ".repeat(800)}:`, "<".repeat(5000), "- Name: ".repeat(600), "tak ".repeat(1200)];
  for (const n of nasty) {
    const t0 = performance.now();
    runPlayground(n);
    assert.ok(performance.now() - t0 < 250, `slow on ${n.slice(0, 12)}…`);
  }
});

test("the output words: every gate has its badge, and the outcome is one plain sentence", () => {
  assert.deepEqual(GATE_BADGES, {
    valid: { label: "Consent valid · draft ready for approval", tone: "leaf" },
    minor: { label: "Held: under 18, needs a guardian receipt", tone: "sun" },
    withdrawn: { label: "Blocked: withdrawn or clear no", tone: "coral" },
  });
  for (const p of PRESETS) {
    const r = runPlayground(p.text);
    assert.match(r.outcome, /^[^.!?]+\.$/, p.id);
    assert.doesNotMatch(r.outcome, /!/);
  }
});

// ─── The island and its module graph ───

/** Every import of a file (value and type), relative ones resolved to files. */
function importsOf(file: string): { local: string[]; packages: string[] } {
  const src = readFileSync(file, "utf8");
  const specs = [...src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']/gm)].map((m) => m[1] ?? m[2]);
  const local = specs.filter((s) => s.startsWith(".")).map((s) => resolve(dirname(file), s)).filter((p) => existsSync(p) && /\.(ts|tsx)$/.test(p));
  return { local, packages: specs.filter((s) => !s.startsWith(".")) };
}

function graph(entry: string): { files: string[]; packages: Set<string> } {
  const files: string[] = [];
  const packages = new Set<string>();
  const todo = [entry];
  while (todo.length > 0) {
    const f = todo.pop() as string;
    if (files.includes(f)) continue;
    files.push(f);
    const { local, packages: p } = importsOf(f);
    for (const x of p) packages.add(x);
    todo.push(...local);
  }
  return { files, packages };
}

const NETWORK = /\bfetch\s*\(|XMLHttpRequest|sendBeacon|\bWebSocket\b|\bEventSource\b|\bnew\s+Image\b|\bimport\s*\(|navigator\.serviceWorker|<form\b|formAction|\baction=/;

test("the playground's module graph makes no network call and stores nothing (CR1-R28.3, OD-L = B)", () => {
  const { files, packages } = graph(join(ROOT, "components", "showcase", "playground.tsx"));
  const names = files.map((f) => rel(ROOT, f)).sort();
  for (const must of ["components/showcase/playground.tsx", "src/platform/simulators/playground-rules.ts", "src/platform/simulators/extract-rules.ts"]) assert.ok(names.includes(must), must);
  assert.deepEqual([...packages].sort(), ["react"], "React is the only package");
  for (const f of files) {
    const code = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(code, NETWORK, rel(ROOT, f));
    assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB|document\.cookie/, rel(ROOT, f));
  }
  // The rules module is pure: its only import is the import-free extract rules.
  assert.deepEqual(importsOf(join(ROOT, "src", "platform", "simulators", "playground-rules.ts")).local.map((f) => rel(ROOT, f)), ["src/platform/simulators/extract-rules.ts"]);
  assert.deepEqual(importsOf(join(ROOT, "src", "platform", "simulators", "extract-rules.ts")), { local: [], packages: [] });
});

test("the islands render text only: no HTML insertion, no inline style, and the playground loads the first preset (CR1-P6)", () => {
  for (const name of ["venn.tsx", "xray-curtain.tsx", "playground.tsx"]) {
    const src = readFileSync(join(ROOT, "components", "showcase", name), "utf8");
    assert.match(src, /^"use client";/, name);
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document\.write|style=\{|style="/, name);
  }
  const src = readFileSync(join(ROOT, "components", "showcase", "playground.tsx"), "utf8");
  assert.match(src, /export function Playground\(\{ presets \}: \{ presets: PlaygroundPreset\[\] \}\)/);
  assert.match(src, /const first = presets\[0\] \?\? null;/);
  assert.match(src, /useState<\{ text: string; result: PlaygroundResult \}>\(\(\) => \(\{ text: first\?\.text \?\? "", result: runPlayground\(first\?\.text \?\? ""\) \}\)\)/, "the first result is computed on the server render too");
  assert.match(src, /aria-pressed=\{presetId === p\.id && text === p\.text\}/);
  assert.match(src, /<label htmlFor=\{`\$\{ids\}-text`\}>Editable source snippet<\/label>/);
  assert.match(src, /Extract facts and check consent/);
  assert.match(src, /aria-live="polite"/);
  assert.match(src, /<em>Simulated<\/em> extractor · no network call/);
  assert.match(src, /type="button" className="btn primary sm"/, "a plain button: there is no form that could submit the text");
});

test("lakh and crore amounts are read the same after the long-run fix, and a run of digits and commas is read once", () => {
  assert.deepEqual(amountsIn("Quote 5,00,000 L for the order"), ["5,00,000 L"]);
  assert.deepEqual(amountsIn("about 2.5 lakh, maybe 1 crore"), ["2.5 lakh", "1 crore"]);
  assert.deepEqual(amountsIn("notebooks,5 lakh total"), ["5 lakh"]);
  assert.deepEqual(amountsIn("12,50,000 lakhs"), ["12,50,000 lakhs"]);
  // Found on a Windows laptop: "1,1,1,..." was read once per digit with backtracking, which grows with the square of its length.
  const run = `${"1,".repeat(2400)}1 lakh`;
  const t0 = performance.now();
  assert.equal(amountsIn(run).length, 1);
  assert.ok(performance.now() - t0 < 50, "a long digit run is read in one pass");
});
