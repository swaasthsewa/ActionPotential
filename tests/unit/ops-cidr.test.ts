// CR1-R53.1 (task 56.2 building block): WHERE OPS_ALLOWED_CIDRS is set, the console refuses other source addresses.
// Addresses are from the documentation ranges (RFC 5737, RFC 3849) and private ranges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BlockList } from "node:net";
import { addressAllowed, parseCidr, parseCidrList } from "../../src/ops/cidr.ts";

const rules = (raw: string) => {
  const r = parseCidrList(raw);
  assert.ok(r !== null, raw);
  return r;
};

test("an empty list allows every address, including one that does not parse", () => {
  assert.deepEqual(parseCidrList(""), []);
  assert.deepEqual(parseCidrList(" , ,"), []);
  assert.equal(addressAllowed("203.0.113.7", []), true);
  assert.equal(addressAllowed("not an address", []), true);
  assert.equal(addressAllowed(null, []), true);
});

test("IPv4 ranges and bare addresses", () => {
  const list = rules("203.0.113.0/24, 198.51.100.7 ,10.0.0.0/8");
  assert.equal(addressAllowed("203.0.113.1", list), true);
  assert.equal(addressAllowed("203.0.113.255", list), true);
  assert.equal(addressAllowed("203.0.114.0", list), false);
  assert.equal(addressAllowed("198.51.100.7", list), true);
  assert.equal(addressAllowed("198.51.100.8", list), false);
  assert.equal(addressAllowed("10.255.255.255", list), true);
  assert.equal(addressAllowed("11.0.0.0", list), false);
  assert.equal(addressAllowed("0.0.0.0", rules("0.0.0.0/0")), true);
  assert.equal(addressAllowed("255.255.255.255", rules("0.0.0.0/0")), true);
  assert.equal(addressAllowed("2001:db8::1", rules("0.0.0.0/0")), false, "an IPv4 range does not cover IPv6");
});

test("IPv6 ranges and bare addresses, in any valid spelling", () => {
  const list = rules("2001:db8:1::/48,2001:DB8:0:0:0:0:0:abcd");
  assert.equal(addressAllowed("2001:db8:1::1", list), true);
  assert.equal(addressAllowed("2001:0db8:0001:ffff:ffff:ffff:ffff:ffff", list), true);
  assert.equal(addressAllowed("2001:db8:2::1", list), false);
  assert.equal(addressAllowed("2001:db8::abcd", list), true);
  assert.equal(addressAllowed("2001:db8::abce", list), false);
  assert.equal(addressAllowed("fe80::1%eth0", rules("fe80::/10")), true, "a zone index is ignored");
  assert.equal(addressAllowed("::1", rules("::1")), true);
  assert.equal(addressAllowed("::", rules("::/0")), true);
  assert.equal(addressAllowed("203.0.113.7", rules("::/0")), false, "an IPv6 range does not cover plain IPv4");
});

test("IPv4-mapped IPv6 addresses are matched as IPv4, in dotted and hex form", () => {
  const list = rules("10.0.0.0/8");
  assert.equal(addressAllowed("::ffff:10.1.2.3", list), true);
  assert.equal(addressAllowed("::FFFF:a01:203", list), true);
  assert.equal(addressAllowed("0:0:0:0:0:ffff:10.1.2.3", list), true);
  assert.equal(addressAllowed("::ffff:11.1.2.3", list), false);
  // A range written in mapped form covers the IPv4 addresses it maps.
  const mapped = rules("::ffff:203.0.113.0/120");
  assert.deepEqual(mapped, [{ family: 4, network: 0xcb007100n, prefix: 24 }]);
  assert.equal(addressAllowed("203.0.113.9", mapped), true);
  assert.equal(addressAllowed("::ffff:203.0.113.9", mapped), true);
  assert.equal(addressAllowed("203.0.114.9", mapped), false);
});

test("an address that does not parse is refused when there is a list (fail closed)", () => {
  const list = rules("0.0.0.0/0,::/0");
  for (const bad of [null, "", "localhost", "203.0.113", "203.0.113.256", "1.2.3.4.5", "010.0.0.1", "1::2::3", "12345::", "::ffff:1.2.3", " "]) {
    assert.equal(addressAllowed(bad, list), false, String(bad));
  }
});

test("invalid entries make the whole list invalid", () => {
  for (const bad of ["10.0.0.0/33", "2001:db8::/129", "10.0.0.5/8", "2001:db8::1/64", "10.0.0.0/", "10.0.0.0/08", "10.0.0.0/-1", "/8", "example.com", "10.0.0.0/8/8", "1:2:3:4:5:6:7:8:9", "fe80::1%eth0", "10.0.0.0 /8"]) {
    assert.equal(parseCidr(bad), null, bad);
    assert.equal(parseCidrList(`203.0.113.0/24,${bad}`), null, bad);
  }
  assert.equal(parseCidrList(["203.0.113.0/24", "nope"]), null, "array input");
});

test("parses valid spellings to the expected rules", () => {
  assert.deepEqual(parseCidr("203.0.113.7"), { family: 4, network: 0xcb007107n, prefix: 32 });
  assert.deepEqual(parseCidr("0.0.0.0/0"), { family: 4, network: 0n, prefix: 0 });
  assert.deepEqual(parseCidr("2001:db8::/32"), { family: 6, network: 0x20010db8n << 96n, prefix: 32 });
  assert.deepEqual(parseCidr("1:2:3:4:5:6:7::"), { family: 6, network: 0x0001000200030004000500060007_0000n, prefix: 128 });
  assert.deepEqual(parseCidr("::1.2.3.4"), { family: 6, network: 0x01020304n, prefix: 128 });
  assert.deepEqual(parseCidr("1:2:3:4:5:6:1.2.3.4"), { family: 6, network: (0x000100020003000400050006n << 32n) | 0x01020304n, prefix: 128 });
});

test("agrees with node:net BlockList on a grid of addresses", () => {
  const entries = ["10.0.0.0/8", "192.168.1.0/24", "203.0.113.7", "2001:db8:1::/48", "2001:db8::abcd", "fe80::/10"];
  const block = new BlockList();
  for (const e of entries) {
    const [addr, prefix] = e.split("/");
    const type = (addr ?? "").includes(":") ? "ipv6" : "ipv4";
    if (prefix === undefined) block.addAddress(addr ?? "", type);
    else block.addSubnet(addr ?? "", Number(prefix), type);
  }
  const list = rules(entries.join(","));
  const probes = [
    "10.0.0.1", "10.200.3.4", "11.0.0.1", "192.168.1.77", "192.168.2.1", "203.0.113.7", "203.0.113.8", "8.8.8.8",
    "2001:db8:1::5", "2001:db8:1:ffff::1", "2001:db8:2::1", "2001:db8::abcd", "fe80::1", "febf::1", "fec0::1", "::1",
    "::ffff:10.9.9.9", "::ffff:192.168.1.1", "::ffff:8.8.8.8",
  ];
  for (const p of probes) {
    assert.equal(addressAllowed(p, list), block.check(p, p.includes(":") ? "ipv6" : "ipv4"), p);
  }
});
