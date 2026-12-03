// Source-address allow-list for the operator console (CR1-R53.1): OPS_ALLOWED_CIDRS is a comma-separated list of IPv4 and
// IPv6 CIDR ranges and bare addresses. An empty list allows every address.
//
// Written without `node:net` (its BlockList would fit) so that this module, like src/platform/config which validates the
// variable with it, stays importable from the Next.js middleware in the edge runtime. Addresses become bigints and a
// range matches when the top `prefix` bits agree. An IPv4-mapped IPv6 address (`::ffff:10.0.0.1`, `::ffff:a00:1`) is
// matched as its IPv4 address, and a range written inside `::ffff:0:0/96` as the IPv4 range it covers.

export interface CidrRule {
  family: 4 | 6;
  /** The network address with the host bits zero. */
  network: bigint;
  prefix: number;
}

interface Address {
  family: 4 | 6;
  value: bigint;
}

const IPV4_MAX = 0xffffffffn;

function parseIpv4(text: string): bigint | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const p of parts) {
    // Decimal only and no leading zeros: "010" is octal to some parsers, so it is refused instead of guessed.
    if (!/^(0|[1-9]\d{0,2})$/.test(p) || Number(p) > 255) return null;
    value = (value << 8n) | BigInt(p);
  }
  return value;
}

function parseIpv6(text: string): bigint | null {
  let head = text;
  let tailV4: bigint | null = null;
  const lastColon = text.lastIndexOf(":");
  if (text.slice(lastColon + 1).includes(".")) {
    tailV4 = parseIpv4(text.slice(lastColon + 1));
    if (tailV4 === null) return null;
    // Keep the colon when the IPv4 part follows "::" directly, so the split below still sees it.
    head = text.slice(0, lastColon) + (text[lastColon - 1] === ":" ? ":" : "");
  }
  const halves = head.split("::");
  if (halves.length > 2) return null;
  const groupsOf = (s: string): string[] | null => {
    if (s === "") return [];
    const g = s.split(":");
    return g.every((x) => /^[0-9a-fA-F]{1,4}$/.test(x)) ? g : null;
  };
  const left = groupsOf(halves[0] as string);
  const right = halves.length === 2 ? groupsOf(halves[1] as string) : [];
  if (left === null || right === null) return null;
  const slots = tailV4 === null ? 8 : 6;
  const given = left.length + right.length;
  if (halves.length === 1 ? given !== slots : given > slots - 1) return null;
  const groups = [...left, ...Array<string>(slots - given).fill("0"), ...right];
  let value = 0n;
  for (const g of groups) value = (value << 16n) | BigInt(parseInt(g, 16));
  if (tailV4 !== null) value = (value << 32n) | tailV4;
  return value;
}

/** An address as family and value; IPv4-mapped IPv6 becomes IPv4. Null when it is not a literal address. */
function parseAddress(text: string): Address | null {
  const raw = text.trim();
  if (raw.includes(":")) {
    const v = parseIpv6(raw);
    if (v === null) return null;
    return v >> 32n === 0xffffn ? { family: 4, value: v & IPV4_MAX } : { family: 6, value: v };
  }
  const v = parseIpv4(raw);
  return v === null ? null : { family: 4, value: v };
}

/**
 * One entry: `a.b.c.d`, `a.b.c.d/n`, an IPv6 address, or `ipv6/n`. Null for anything else, including a prefix out of range
 * and a range with host bits set (`10.0.0.5/8`), which is refused because it usually means a typo.
 */
export function parseCidr(entry: string): CidrRule | null {
  const text = entry.trim();
  const slash = text.indexOf("/");
  const addrText = slash < 0 ? text : text.slice(0, slash);
  const prefixText = slash < 0 ? null : text.slice(slash + 1);
  const isV6 = addrText.includes(":");
  const value = isV6 ? parseIpv6(addrText) : parseIpv4(addrText);
  if (value === null) return null;
  const bits = isV6 ? 128 : 32;
  let prefix = bits;
  if (prefixText !== null) {
    if (!/^(0|[1-9]\d{0,2})$/.test(prefixText)) return null;
    prefix = Number(prefixText);
    if (prefix > bits) return null;
  }
  const hostMask = (1n << BigInt(bits - prefix)) - 1n;
  if ((value & hostMask) !== 0n) return null;
  if (isV6 && prefix >= 96 && value >> 32n === 0xffffn) return { family: 4, network: value & IPV4_MAX, prefix: prefix - 96 };
  return { family: isV6 ? 6 : 4, network: value, prefix };
}

/**
 * The rules from an OPS_ALLOWED_CIDRS value (a comma-separated string) or from its entries. Empty entries are skipped.
 * Null when any entry is not valid, so a typo is reported at start instead of silently narrowing or widening the list.
 */
export function parseCidrList(input: string | readonly string[]): CidrRule[] | null {
  const entries = (typeof input === "string" ? input.split(",") : input).map((e) => e.trim()).filter((e) => e !== "");
  const rules: CidrRule[] = [];
  for (const e of entries) {
    const r = parseCidr(e);
    if (r === null) return null;
    rules.push(r);
  }
  return rules;
}

/**
 * True when the address is inside one of the rules, or when there are no rules (OPS_ALLOWED_CIDRS unset). An address that
 * does not parse is refused whenever there is a list (fail closed). A zone index (`fe80::1%eth0`) is ignored.
 */
export function addressAllowed(ip: string | null, rules: readonly CidrRule[]): boolean {
  if (rules.length === 0) return true;
  if (ip === null) return false;
  const addr = parseAddress(ip.replace(/%.*$/, ""));
  if (addr === null) return false;
  const bits = addr.family === 4 ? 32 : 128;
  return rules.some((r) => r.family === addr.family && addr.value >> BigInt(bits - r.prefix) === r.network >> BigInt(bits - r.prefix));
}
