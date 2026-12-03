// CR2-P12: the morning brief never connects to a loopback, private, link-local, unique-local, CGNAT, multicast, this-network or
// metadata address, including after DNS resolution, in IPv4-mapped and other IPv4-carrying IPv6 forms, and on redirects
// (CR-02 W2-D4; CR2-R21.4). Property runs over generated addresses in every refused range (seeded mulberry32, at least 100 per
// range; FAST_CHECK_SEED replays; the seed is printed on failure), against a reference written separately in this file. The
// delivery is driven with a fake lookup and a fake connection, so nothing leaves the machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BLOCKED_V4, checkWebhookUrl, classifyAddress, vetWebhookUrl, type LookupAddress } from "../../src/modules/scheduler-jobs/ssrf.ts";
import { deliverWebhook, type PostTarget } from "../../src/modules/scheduler-jobs/webhook.ts";

const seed = Number(process.env.FAST_CHECK_SEED ?? 20261204) >>> 0;
const RUNS = 120;
function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(seed);
const u32 = (): number => Math.floor(rnd() * 2 ** 32) >>> 0;
const why = (what: string, run: number) => `${what} (seed ${seed}, run ${run}; replay with FAST_CHECK_SEED=${seed})`;

// ─── Reference ranges, written here independently of src (numbers, not bigints) ───

const REF_V4: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const ip4n = (s: string): number => s.split(".").reduce((a, p) => a * 256 + Number(p), 0);
const n2ip4 = (n: number): string => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join(".");
const refBlockedV4 = (n: number): boolean => REF_V4.some(([a, p]) => Math.floor(n / 2 ** (32 - p)) === Math.floor(ip4n(a) / 2 ** (32 - p)));
const inV4 = (a: string, p: number): number => {
  const base = ip4n(a);
  const size = 2 ** (32 - p);
  return (base + Math.floor(rnd() * size)) >>> 0;
};
const hex4 = (n: number): string => n.toString(16);
const v4AsHexPair = (n: number): string => `${hex4(n >>> 16)}:${hex4(n & 0xffff)}`;

/** A random IPv6 address in a range given as its first groups and the prefix length, printed in full or compressed form. */
function inV6(groups: number[], prefix: number): string {
  const g = Array.from({ length: 8 }, (_, i) => groups[i] ?? 0);
  for (let bit = prefix; bit < 128; bit++) {
    if (rnd() < 0.5) {
      const i = Math.floor(bit / 16);
      g[i] = (g[i] as number) ^ (1 << (15 - (bit % 16)));
    }
  }
  const full = g.map((x) => x.toString(16)).join(":");
  if (rnd() < 0.5) return full;
  // Compress the longest run of zero groups.
  let best = [-1, 0];
  for (let i = 0; i < 8; ) {
    if (g[i] !== 0) { i++; continue; }
    let j = i;
    while (j < 8 && g[j] === 0) j++;
    if (j - i > (best[1] as number)) best = [i, j - i];
    i = j;
  }
  if ((best[1] as number) < 2) return full;
  const [s, l] = best as [number, number];
  return `${g.slice(0, s).map((x) => x.toString(16)).join(":")}::${g.slice(s + l).map((x) => x.toString(16)).join(":")}`;
}

test("CR2-P12: every generated address in a refused IPv4 range is refused, also as ::ffff:, NAT64 and 6to4 forms", () => {
  for (const [a, p] of REF_V4) {
    for (let run = 0; run < RUNS; run++) {
      const n = inV4(a, p);
      const ip = n2ip4(n);
      assert.equal(classifyAddress(ip).ok, false, why(`${ip} in ${a}/${p}`, run));
      for (const form of [`::ffff:${ip}`, `::ffff:${v4AsHexPair(n)}`, `0:0:0:0:0:ffff:${ip}`, `64:ff9b::${ip}`, `2002:${v4AsHexPair(n)}::1`, `::${ip}`]) {
        assert.equal(classifyAddress(form).ok, false, why(`${form} (from ${ip})`, run));
      }
    }
  }
  // The metadata address has its own reason, before link-local.
  assert.deepEqual(classifyAddress("169.254.169.254"), { ok: false, reason: "metadata" });
  assert.deepEqual(classifyAddress("::ffff:169.254.169.254"), { ok: false, reason: "metadata" });
  assert.deepEqual(classifyAddress("::ffff:a9fe:a9fe"), { ok: false, reason: "metadata" });
  assert.deepEqual(classifyAddress("100.100.100.200"), { ok: false, reason: "cgnat" });
  assert.deepEqual(classifyAddress("0.0.0.0"), { ok: false, reason: "this_network" });
  assert.deepEqual(classifyAddress("255.255.255.255"), { ok: false, reason: "reserved" });
  assert.equal(BLOCKED_V4.length, REF_V4.length + 1, "the source list and the reference list name the same ranges");
});

test("CR2-P12: refused IPv6 ranges (loopback, unspecified, link-local, unique-local, site-local, multicast, documentation, metadata)", () => {
  const ranges: [number[], number, string][] = [
    [[0xfe80], 10, "link_local"],
    [[0xfc00], 7, "unique_local"],
    [[0xfec0], 10, "private"],
    [[0xff00], 8, "multicast"],
    [[0x2001, 0x0db8], 32, "documentation"],
    [[0x2001, 0x0000], 23, "reserved"],
    [[0x0100, 0, 0, 0], 64, "reserved"],
    [[0x4000], 2, "reserved"],
    [[0x8000], 1, "reserved"],
  ];
  for (const [g, p, reason] of ranges) {
    for (let run = 0; run < RUNS; run++) {
      const ip = inV6(g, p);
      const v = classifyAddress(ip);
      assert.equal(v.ok, false, why(`${ip} in ${g.map((x) => x.toString(16)).join(":")}::/${p}`, run));
      if (reason !== "reserved" && reason !== "unique_local" && !v.ok) assert.equal(v.reason, reason, why(ip, run));
    }
  }
  for (const ip of ["::1", "::", "0:0:0:0:0:0:0:1", "[::1]", "fd00:ec2::254", "fe80::1%eth0", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1", "2002:c0a8:0101::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2"]) {
    assert.equal(classifyAddress(ip).ok, false, ip);
  }
  assert.deepEqual(classifyAddress("fd00:ec2::254"), { ok: false, reason: "metadata" });
});

test("CR2-P12: public addresses pass, and the source agrees with the reference on random IPv4 (seeded)", () => {
  for (let run = 0; run < 2000; run++) {
    const n = u32();
    const ip = n2ip4(n);
    assert.equal(classifyAddress(ip).ok, !refBlockedV4(n), why(ip, run));
    assert.equal(classifyAddress(`::ffff:${ip}`).ok, !refBlockedV4(n), why(`::ffff:${ip}`, run));
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "13.235.0.1", "2606:4700:4700::1111", "2404:6800:4009:80b::200e", "64:ff9b::808:808"]) assert.ok(classifyAddress(ip).ok, ip);
  for (const bad of ["", "localhost", "1.2.3", "1.2.3.4.5", "01.2.3.4", "256.1.1.1", "1::2::3", "gggg::1", "1.2.3.4/8"]) assert.equal(classifyAddress(bad).ok, false, bad);
});

test("the URL shape: https on 443 only, no credentials, no local names; tricky IPv4 spellings are normalised and refused", () => {
  const refused: [string, string][] = [
    ["http://hooks.example.com/x", "not_https"],
    ["ftp://hooks.example.com/x", "not_https"],
    ["https://user:pw@hooks.example.com/x", "has_credentials"],
    ["https://hooks.example.com:8443/x", "bad_port"],
    ["https://localhost/x", "private_name"],
    ["https://brief.localhost/x", "private_name"],
    ["https://metadata.google.internal/computeMetadata", "private_name"],
    ["https://printer.local/x", "private_name"],
    ["https://intranet/x", "private_name"],
    ["https://127.0.0.1/x", "blocked_address"],
    ["https://0x7f.1/x", "blocked_address"],
    ["https://2130706433/x", "blocked_address"],
    ["https://0177.0.0.1/x", "blocked_address"],
    ["https://[::1]/x", "blocked_address"],
    ["https://[::ffff:7f00:1]/x", "blocked_address"],
    ["https://[::ffff:169.254.169.254]/latest/meta-data", "blocked_address"],
    ["https://169.254.169.254/latest/meta-data", "blocked_address"],
    ["https://10.0.0.5/hook", "blocked_address"],
    ["https://100.64.1.1/hook", "blocked_address"],
    ["not a url", "bad_url"],
    ["", "bad_url"],
  ];
  for (const [url, reason] of refused) {
    const r = checkWebhookUrl(url);
    assert.equal(r.ok, false, url);
    if (!r.ok) assert.equal(r.reason, reason, url);
  }
  assert.equal(checkWebhookUrl(`https://hooks.example.com/${"a".repeat(2100)}`).ok, false);
  const ok = checkWebhookUrl("https://Hooks.Example.com:443/services/T000/B000/xyz?a=1#frag");
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.host, "hooks.example.com");
    assert.equal(ok.url.hash, "");
  }
});

const PUBLIC: LookupAddress[] = [
  { address: "13.235.0.10", family: 4 },
  { address: "2404:6800:4009:80b::200e", family: 6 },
];

test("CR2-P12 after DNS: a name with ANY non-public address is refused, and the connection goes to the vetted address (seeded)", async () => {
  const blockedSamples = (): LookupAddress => {
    const pick = REF_V4[Math.floor(rnd() * REF_V4.length)] as [string, number];
    const n = inV4(pick[0], pick[1]);
    const forms = [n2ip4(n), `::ffff:${n2ip4(n)}`, "::1", "fe80::1", "fd12:3456::1", "ff02::1"];
    const address = forms[Math.floor(rnd() * forms.length)] as string;
    return { address, family: address.includes(":") ? 6 : 4 };
  };
  for (let run = 0; run < 200; run++) {
    const answers = [...PUBLIC.slice(0, 1 + Math.floor(rnd() * 2)), blockedSamples()].sort(() => rnd() - 0.5);
    const posts: PostTarget[] = [];
    const v = await vetWebhookUrl("https://hooks.example.com/services/x", async () => answers);
    assert.equal(v.ok, false, why(`answers ${JSON.stringify(answers)}`, run));
    const r = await deliverWebhook("https://hooks.example.com/services/x", "{}", {
      lookup: async () => answers,
      post: async (t) => {
        posts.push(t);
        return { status: 200 };
      },
      sleep: async () => {},
    });
    assert.equal(r.ok, false, why("delivery refused", run));
    assert.equal(posts.length, 0, why("no connection to a name with a private address", run));
  }
  // All public: the connection is made to the first answer, by IP, with the name as TLS server name and Host header.
  const seen: PostTarget[] = [];
  const r = await deliverWebhook("https://hooks.example.com/services/T0/B0/secret?token=abc", '{"text":"x"}', {
    lookup: async () => PUBLIC,
    post: async (t) => {
      seen.push(t);
      return { status: 200 };
    },
  });
  assert.deepEqual(r, { ok: true, attempts: 1 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.address, "13.235.0.10");
  assert.equal(seen[0]?.host, "hooks.example.com");
  assert.equal(seen[0]?.path, "/services/T0/B0/secret?token=abc");
  assert.equal(seen[0]?.timeoutMs, 5000);
});

test("CR2-P12 on redirects: a 3xx is never followed and never retried; the Location is not read", async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    let posts = 0;
    const logged: unknown[] = [];
    const r = await deliverWebhook("https://hooks.example.com/x", "{}", {
      lookup: async () => PUBLIC,
      post: async () => {
        posts++;
        return { status };
      },
      sleep: async () => {},
      onAttempt: (e) => logged.push(e),
    });
    assert.deepEqual(r, { ok: false, attempts: 1, outcome: "redirect_refused" });
    assert.equal(posts, 1);
    assert.deepEqual(logged, [{ host: "hooks.example.com", attempt: 1, outcome: "redirect_refused" }]);
  }
});

test("at most 3 attempts with 1 s and 3 s backoff, only for timeouts, network errors, 429 and 5xx; logs never hold the path or query", async () => {
  const secretUrl = "https://hooks.example.com/services/T0/B0/very-secret-part?token=hidden";
  const cases: { replies: (number | "timeout" | "reset")[]; ok: boolean; attempts: number; outcome?: string }[] = [
    { replies: [500, 502, 503], ok: false, attempts: 3, outcome: "status_503" },
    { replies: ["timeout", "reset", 200], ok: true, attempts: 3 },
    { replies: [429, 200], ok: true, attempts: 2 },
    { replies: [404], ok: false, attempts: 1, outcome: "status_404" },
    { replies: [400], ok: false, attempts: 1, outcome: "status_400" },
    { replies: ["timeout", "timeout", "timeout"], ok: false, attempts: 3, outcome: "timeout" },
  ];
  for (const c of cases) {
    const waits: number[] = [];
    const lines: string[] = [];
    let i = 0;
    const r = await deliverWebhook(secretUrl, "{}", {
      lookup: async () => PUBLIC,
      post: async () => {
        const reply = c.replies[i++];
        if (reply === "timeout") throw Object.assign(new Error("timed out"), { code: "ETIMEDOUT" });
        if (reply === "reset") throw Object.assign(new Error(`socket hang up ${secretUrl}`), { code: "ECONNRESET" });
        return { status: reply as number };
      },
      sleep: async (ms) => {
        waits.push(ms);
      },
      onAttempt: (e) => lines.push(JSON.stringify(e)),
    });
    assert.equal(r.ok, c.ok, JSON.stringify(c));
    assert.equal(r.attempts, c.attempts, JSON.stringify(c));
    if (!r.ok) assert.equal(r.outcome, c.outcome);
    assert.equal(i, c.attempts, "one connection per attempt");
    assert.deepEqual(waits, [1000, 3000].slice(0, c.attempts - 1));
    for (const l of lines) {
      assert.ok(!l.includes("services") && !l.includes("secret") && !l.includes("token") && !l.includes("hidden"), l);
      assert.ok(l.includes('"host":"hooks.example.com"'));
    }
  }
  // A DNS failure is retried; a refused address is not.
  let lookups = 0;
  const r = await deliverWebhook(secretUrl, "{}", {
    lookup: async () => {
      lookups++;
      throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
    },
    post: async () => ({ status: 200 }),
    sleep: async () => {},
  });
  assert.deepEqual(r, { ok: false, attempts: 3, outcome: "unresolved" });
  assert.equal(lookups, 3);
  // Each attempt resolves once and connects to what it vetted: a name that turns private on the second lookup is refused.
  let call = 0;
  let posts = 0;
  const rebind = await deliverWebhook(secretUrl, "{}", {
    lookup: async () => (++call === 1 ? PUBLIC : [{ address: "127.0.0.1", family: 4 }]),
    post: async () => {
      posts++;
      return { status: 503 };
    },
    sleep: async () => {},
  });
  assert.deepEqual(rebind, { ok: false, attempts: 2, outcome: "blocked_address" });
  assert.equal(posts, 1);
});
