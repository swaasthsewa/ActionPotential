// CR1-R53.1, CR1-R53.3 (task 56.1): RFC 6238 TOTP for operators, the base32 codec, the otpauth URI, drift and replay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { base32Decode, base32Encode, generateSecret, hotp, otpauthUri, stepAt, totpAt, verifyTotp } from "../../src/ops/totp.ts";

// RFC 6238 Appendix B, SHA1 rows. The key is the ASCII string "12345678901234567890".
const RFC_KEY = Buffer.from("12345678901234567890", "ascii");
const RFC_SECRET = base32Encode(RFC_KEY);
const RFC_VECTORS: [seconds: number, code8: string][] = [
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"],
];

test("RFC 6238 Appendix B SHA1 vectors, 8 digits", () => {
  for (const [seconds, code] of RFC_VECTORS) {
    assert.equal(totpAt(RFC_SECRET, seconds * 1000, 8), code, `T=${seconds}`);
    assert.equal(hotp(RFC_KEY, Math.floor(seconds / 30), 8), code, `T=${seconds}`);
  }
});

test("the 6-digit code is the same truncation taken mod 10^6", () => {
  for (const [seconds, code] of RFC_VECTORS) {
    assert.equal(totpAt(RFC_SECRET, seconds * 1000), code.slice(2), `T=${seconds}`);
    const r = verifyTotp(RFC_SECRET, code.slice(2), seconds * 1000, null);
    assert.deepEqual(r, { ok: true, step: Math.floor(seconds / 30) });
  }
});

test("RFC 4226 Appendix D HOTP values for counters 0 to 9", () => {
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  expected.forEach((code, counter) => assert.equal(hotp(RFC_KEY, counter), code));
});

test("base32 matches the RFC 4648 section 10 vectors without padding, and round trips", () => {
  const vectors: [string, string][] = [["", ""], ["f", "MY"], ["fo", "MZXQ"], ["foo", "MZXW6"], ["foob", "MZXW6YQ"], ["fooba", "MZXW6YTB"], ["foobar", "MZXW6YTBOI"]];
  for (const [plain, encoded] of vectors) {
    assert.equal(base32Encode(Buffer.from(plain)), encoded);
    assert.equal(base32Decode(encoded)?.toString(), plain);
    assert.equal(base32Decode(`${encoded}${"=".repeat((8 - (encoded.length % 8)) % 8)}`)?.toString(), plain, "padded");
    assert.equal(base32Decode(encoded.toLowerCase())?.toString(), plain, "lower case");
  }
  assert.equal(RFC_SECRET, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual(base32Decode("GEZD GNBV-GY3T QOJQ GEZD GNBV GY3T QOJQ"), RFC_KEY, "groups with spaces and hyphens");
  for (let n = 0; n < 50; n++) {
    const bytes = Buffer.from(Array.from({ length: n }, (_, i) => (i * 37 + n) & 255));
    assert.deepEqual(base32Decode(base32Encode(bytes)), bytes);
  }
});

test("base32 refuses characters outside the alphabet, impossible lengths and non-zero trailing bits", () => {
  for (const bad of ["MZXW1", "MZXW8", "MZ!W6", "M", "MZX", "MZXW6Y", "MZ======X", "MZXW6=YQ"]) assert.equal(base32Decode(bad), null, bad);
  // "MY" is "f"; "MZ" decodes to the same byte but sets an unused trailing bit, so it is not a canonical encoding.
  assert.equal(base32Decode("MZ"), null);
  assert.equal(base32Decode("MZ=="), null);
});

test("generateSecret gives 20 random bytes as 32 base32 characters", () => {
  const a = generateSecret();
  const b = generateSecret();
  assert.match(a, /^[A-Z2-7]{32}$/);
  assert.equal(base32Decode(a)?.length, 20);
  assert.notEqual(a, b);
});

test("otpauthUri URI-encodes the label and issuer and states the parameters", () => {
  const secret = generateSecret();
  const uri = otpauthUri("Action Potential", "ops+one@example.com", secret);
  assert.equal(uri, `otpauth://totp/Action%20Potential:ops%2Bone%40example.com?secret=${secret}&issuer=Action%20Potential&algorithm=SHA1&digits=6&period=30`);
  const parsed = new URL(uri);
  assert.equal(parsed.protocol, "otpauth:");
  assert.equal(parsed.searchParams.get("secret"), secret);
  assert.equal(parsed.searchParams.get("issuer"), "Action Potential");
  assert.equal(otpauthUri("A&B", "a@example.com", secret).includes("issuer=A%26B&"), true, "an & cannot start a new parameter");
});

test("otpauthUri refuses a colon in the label parts, an empty part and a secret that is not base32", () => {
  const secret = generateSecret();
  assert.throws(() => otpauthUri("Ops:Console", "a@example.com", secret), TypeError);
  assert.throws(() => otpauthUri("Ops", "a:b@example.com", secret), TypeError);
  assert.throws(() => otpauthUri(" ", "a@example.com", secret), TypeError);
  assert.throws(() => otpauthUri("Ops", "", secret), TypeError);
  assert.throws(() => otpauthUri("Ops", "a@example.com", "not base32!"), TypeError);
});

test("one step of drift either side is accepted, two are not", () => {
  const now = 1_700_000_000_000;
  const step = stepAt(now);
  const codeFor = (s: number) => hotp(RFC_KEY, s);
  assert.deepEqual(verifyTotp(RFC_SECRET, codeFor(step), now, null), { ok: true, step });
  assert.deepEqual(verifyTotp(RFC_SECRET, codeFor(step - 1), now, null), { ok: true, step: step - 1 });
  assert.deepEqual(verifyTotp(RFC_SECRET, codeFor(step + 1), now, null), { ok: true, step: step + 1 });
  for (const s of [step - 2, step + 2]) {
    // A code from two steps away could equal a nearby one by chance; skip the assertion in that one-in-a-million case.
    if ([step - 1, step, step + 1].some((n) => codeFor(n) === codeFor(s))) continue;
    assert.deepEqual(verifyTotp(RFC_SECRET, codeFor(s), now, null), { ok: false, reason: "wrong" });
  }
});

test("a step boundary: the code of the step just ended still works for one more step", () => {
  const start = 1_000_020 * 30_000; // the first millisecond of a step
  const previous = hotp(RFC_KEY, stepAt(start) - 1);
  assert.equal(verifyTotp(RFC_SECRET, previous, start, null).ok, true);
  assert.equal(verifyTotp(RFC_SECRET, previous, start + 29_999, null).ok, true);
});

test("replay guard: a code whose step is at or before lastUsedStep is refused", () => {
  const now = 1_700_000_000_000;
  const step = stepAt(now);
  const code = hotp(RFC_KEY, step);
  const first = verifyTotp(RFC_SECRET, code, now, null);
  assert.deepEqual(first, { ok: true, step });
  // The same code again within its step, and in the next step while it is still inside the drift window.
  assert.deepEqual(verifyTotp(RFC_SECRET, code, now + 5_000, step), { ok: false, reason: "replayed" });
  assert.deepEqual(verifyTotp(RFC_SECRET, code, now + 30_000, step), { ok: false, reason: "replayed" });
  // An older code after a newer one was used.
  assert.deepEqual(verifyTotp(RFC_SECRET, hotp(RFC_KEY, step - 1), now, step), { ok: false, reason: "replayed" });
  // The next step's code is fresh.
  assert.deepEqual(verifyTotp(RFC_SECRET, hotp(RFC_KEY, step + 1), now + 30_000, step), { ok: true, step: step + 1 });
});

test("malformed codes are refused before any comparison", () => {
  const now = 1_700_000_000_000;
  for (const bad of ["", "12345", "1234567", "12a456", "１２３４５６", "-12345", null, undefined, 123456, ["123456"]]) {
    assert.deepEqual(verifyTotp(RFC_SECRET, bad, now, null), { ok: false, reason: "malformed" }, String(bad));
  }
  const code = hotp(RFC_KEY, stepAt(now));
  assert.equal(verifyTotp(RFC_SECRET, ` ${code.slice(0, 3)} ${code.slice(3)} `, now, null).ok, true, "spaces are ignored");
});

test("a bad stored secret, clock value or lastUsedStep is a server fault and throws", () => {
  assert.throws(() => verifyTotp("not base32!", "123456", 0, null), TypeError);
  assert.throws(() => verifyTotp("", "123456", 0, null), TypeError);
  assert.throws(() => verifyTotp(RFC_SECRET, "123456", Number.NaN, null), RangeError);
  assert.throws(() => verifyTotp(RFC_SECRET, "123456", -1, null), RangeError);
  assert.throws(() => verifyTotp(RFC_SECRET, "123456", 0, 1.5), RangeError);
  assert.throws(() => hotp(RFC_KEY, -1), RangeError);
  assert.throws(() => hotp(RFC_KEY, 0, 9), RangeError);
});

test("near the epoch the negative step is skipped, not computed", () => {
  assert.deepEqual(verifyTotp(RFC_SECRET, hotp(RFC_KEY, 0), 0, null), { ok: true, step: 0 });
  assert.deepEqual(verifyTotp(RFC_SECRET, hotp(RFC_KEY, 1), 0, null), { ok: true, step: 1 });
});
