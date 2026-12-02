// Upload body limit (CR1-R8.1, CR-D06, AC-R29.2): a missing, malformed or oversize Content-Length is refused with a plain
// reason before the body is read, on /api/imports and /api/captures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { UPLOAD_BODY_LIMITS, checkContentLength, megabytes } from "../../src/modules/upload/content-length.ts";
import { SIZE_LIMITS } from "../../src/modules/upload/index.ts";
import { IMPORT_KINDS } from "../../src/modules/imports/index.ts";
import { MAX_IMAGE_BYTES } from "../../src/modules/capture/index.ts";
import { MAX_AUDIO_BYTES } from "../../src/modules/capture/voice-note.ts";
import { checkText } from "../../scripts/check-copy.ts";

const MB = 1024 * 1024;

test("a missing Content-Length is refused with 411 and a reason (a chunked body has no size until it is read)", () => {
  const r = checkContentLength(null, 10 * MB);
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.status === 411 && r.code === "length_required");
  assert.ok(!r.ok && /did not say how large it is/.test(r.reason));
});

test("a malformed Content-Length is refused with 400 and a reason", () => {
  for (const v of ["", " ", "abc", "-1", "+5", "1.5", "1e3", "0x10", "10, 10", "1 0", "99999999999999999999", "Infinity", "NaN"]) {
    const r = checkContentLength(v, 10 * MB);
    assert.ok(!r.ok && r.status === 400 && r.code === "length_invalid", JSON.stringify(v));
    assert.ok(!r.ok && /not a whole number of bytes/.test(r.reason));
  }
});

test("a Content-Length over the limit is refused with 413 and the route's reason, or one that names the limit", () => {
  const over = checkContentLength(String(10 * MB + 1), 10 * MB);
  assert.ok(!over.ok && over.status === 413 && over.code === "too_large");
  assert.ok(!over.ok && over.reason.includes("10 MB limit"));
  const custom = checkContentLength(String(10 * MB + 1), 10 * MB, "This photo is over 10 MB.");
  assert.ok(!custom.ok && custom.reason === "This photo is over 10 MB.");
});

test("a Content-Length up to the limit passes with its value, spaces around it allowed", () => {
  assert.deepEqual(checkContentLength("0", 10), { ok: true, bytes: 0 });
  assert.deepEqual(checkContentLength("10", 10), { ok: true, bytes: 10 });
  assert.deepEqual(checkContentLength(" 7 ", 10), { ok: true, bytes: 7 });
  assert.deepEqual(checkContentLength("007", 10), { ok: true, bytes: 7 });
  assert.equal(checkContentLength("11", 10).ok, false);
});

test("the route limits are the file limits plus framing room, and come from the size limits in the code", () => {
  assert.equal(UPLOAD_BODY_LIMITS.imports, Math.max(...IMPORT_KINDS.map((k) => SIZE_LIMITS[k])) + MB);
  assert.equal(UPLOAD_BODY_LIMITS.imports, 201 * MB);
  assert.equal(SIZE_LIMITS.image, MAX_IMAGE_BYTES, "the capture route's photo limit and the upload limit agree");
  assert.equal(UPLOAD_BODY_LIMITS.captures, MAX_IMAGE_BYTES + MAX_AUDIO_BYTES + 64 * 1024, "a photo, a voice note and the form fields (CR-01 task 50.3)");
});

test("megabytes rounds up, so the stated limit is never below the real one", () => {
  assert.equal(megabytes(10 * MB), "10 MB");
  assert.equal(megabytes(10 * MB + 1), "11 MB");
});

test("every refusal reason is plain copy: no banned words and no exclamation marks", () => {
  const reasons = [checkContentLength(null, 1), checkContentLength("x", 1), checkContentLength("2", 1)].flatMap((r) => (r.ok ? [] : [r.reason]));
  assert.equal(reasons.length, 3);
  for (const reason of reasons) {
    assert.deepEqual(checkText("reason", reason), [], reason);
    assert.doesNotMatch(reason, /!/);
  }
});

for (const route of ["app/api/imports/route.ts", "app/api/captures/route.ts"]) {
  test(`${route} checks Content-Length before it reads the body, and never treats a missing one as 0`, () => {
    const src = readFileSync(route, "utf8");
    const check = src.indexOf("checkContentLength(req.headers.get(\"content-length\")");
    const read = src.indexOf("req.formData()");
    assert.ok(check > 0, "calls checkContentLength on the request header");
    assert.ok(read > check, "the check comes before the body is read");
    assert.doesNotMatch(src, /content-length"\)\s*\?\?\s*"0"/, "no missing-length-as-0 fallback");
    assert.match(src, /length\.status/, "answers with the status the check gives");
  });
}
