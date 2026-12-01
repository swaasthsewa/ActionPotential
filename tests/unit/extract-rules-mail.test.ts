// Simulated email_extract on a mail thread (AC-R6.6, AC-R13.4): the sender in a "From:" header is the person, never "From".
import { test } from "node:test";
import assert from "node:assert/strict";
import { simulateExtract } from "../../src/platform/simulators/extract-rules.ts";

test("a mail thread's From header names the sender without the address, and no person is called From", () => {
  const data = [
    "[source s1]",
    "From: You",
    "Date: Mon, 2 Nov 2026 10:00:00 +0530",
    "Subject: Art kits",
    "",
    "Sending the list today.",
    "",
    "From: Sunita Verma <sunita@verma-schools.example.com>",
    "Date: Tue, 3 Nov 2026 10:00:00 +0530",
    "Subject: Re: Art kits",
    "",
    "Thanks, received.",
  ].join("\n");
  const people = simulateExtract(data).facts.filter((f) => f.kind === "person");
  assert.deepEqual(people.map((p) => [p.value, p.confidence]), [["Sunita Verma", "high"]]);
  assert.equal(people[0].quote, "From: Sunita Verma <sunita@verma-schools.example.com>");
});
