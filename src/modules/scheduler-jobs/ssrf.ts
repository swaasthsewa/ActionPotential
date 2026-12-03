// The SSRF guard of the morning brief (CR-02 W2-D4; CR2-R21.4, CR2-P12; design "Reminders"). Pure apart from the injected DNS
// lookup. A webhook address is accepted only when it is https on the standard port with no user name or password, its host is
// not a local name, and EVERY address its name resolves to is a public unicast address. The caller then connects to the
// vetted address itself (webhook.ts), so a second lookup cannot answer differently (DNS rebinding).
//
// Refused IPv4 ranges: 0.0.0.0/8, 10/8, 100.64/10 (CGNAT), 127/8, 169.254/16 (link-local, and 169.254.169.254, the cloud
// metadata address), 172.16/12, 192.0.0/24, 192.0.2/24, 192.88.99/24, 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24,
// 224/4 (multicast) and 240/4 (reserved, with the broadcast address). IPv6 is allowed only inside 2000::/3 (global unicast),
// less 2001::/23 (protocol assignments, Teredo), 2001:db8::/32 and 3fff::/20 (documentation) and 5f00::/16 (SRv6). Forms that
// carry an IPv4 address are judged by that address: IPv4-mapped ::ffff:0:0/96, NAT64 64:ff9b::/96 and 6to4 2002::/16; the
// deprecated IPv4-compatible ::/96 is always refused. Everything else outside 2000::/3 (::1, ::, fe80::/10, fc00::/7 with AWS's fd00:ec2::254, fec0::/10,
// ff00::/8, 100::/64, 64:ff9b:1::/48) is refused. Written without node:net so the property test can run it on generated
// values; addresses are bigints and a range matches when its top bits agree.

export type AddressRefusal =
  | "not_an_address"
  | "unspecified"
  | "this_network"
  | "loopback"
  | "private"
  | "cgnat"
  | "link_local"
  | "metadata"
  | "unique_local"
  | "multicast"
  | "documentation"
  | "reserved";

export type AddressVerdict = { ok: true; family: 4 | 6 } | { ok: false; reason: AddressRefusal };

interface Range {
  network: bigint;
  prefix: number;
  reason: AddressRefusal;
}

const V4_MAX = 0xffffffffn;

export function parseIpv4(text: string): bigint | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const p of parts) {
    // Decimal only, no leading zeros: "010" means octal to some resolvers, so it is refused rather than guessed.
    if (!/^(0|[1-9]\d{0,2})$/.test(p) || Number(p) > 255) return null;
    value = (value << 8n) | BigInt(p);
  }
  return value;
}

export function parseIpv6(input: string): bigint | null {
  const text = input.startsWith("[") && input.endsWith("]") ? input.slice(1, -1) : input;
  if (text.includes("%")) return null; // a zone index means a link-local scope; refused as not an address
  let head = text;
  let tail: bigint | null = null;
  const lastColon = text.lastIndexOf(":");
  if (lastColon < 0) return null;
  if (text.slice(lastColon + 1).includes(".")) {
    tail = parseIpv4(text.slice(lastColon + 1));
    if (tail === null) return null;
    head = text.slice(0, lastColon) + (text[lastColon - 1] === ":" ? ":" : "");
  }
  const halves = head.split("::");
  if (halves.length > 2) return null;
  const groups = (s: string): string[] | null => {
    if (s === "") return [];
    const g = s.split(":");
    return g.every((x) => /^[0-9a-fA-F]{1,4}$/.test(x)) ? g : null;
  };
  const left = groups(halves[0] ?? "");
  const right = halves.length === 2 ? groups(halves[1] ?? "") : [];
  if (left === null || right === null) return null;
  const slots = tail === null ? 8 : 6;
  const given = left.length + right.length;
  if (halves.length === 1 ? given !== slots : given > slots - 1) return null;
  const all = [...left, ...Array<string>(slots - given).fill("0"), ...right];
  let value = 0n;
  for (const g of all) value = (value << 16n) | BigInt(parseInt(g, 16));
  if (tail !== null) value = (value << 32n) | tail;
  return value;
}

const v4 = (cidr: string, reason: AddressRefusal): Range => {
  const [a, p] = cidr.split("/");
  const network = parseIpv4(a ?? "");
  if (network === null) throw new Error(`bad range ${cidr}`);
  return { network, prefix: Number(p ?? 32), reason };
};
const v6 = (cidr: string, reason: AddressRefusal): Range => {
  const [a, p] = cidr.split("/");
  const network = parseIpv6(a ?? "");
  if (network === null) throw new Error(`bad range ${cidr}`);
  return { network, prefix: Number(p ?? 128), reason };
};

/** Refused IPv4 ranges, most specific first (the metadata address before link-local). */
export const BLOCKED_V4: readonly Range[] = [
  v4("169.254.169.254/32", "metadata"),
  v4("0.0.0.0/8", "this_network"),
  v4("10.0.0.0/8", "private"),
  v4("100.64.0.0/10", "cgnat"),
  v4("127.0.0.0/8", "loopback"),
  v4("169.254.0.0/16", "link_local"),
  v4("172.16.0.0/12", "private"),
  v4("192.0.0.0/24", "reserved"),
  v4("192.0.2.0/24", "documentation"),
  v4("192.88.99.0/24", "reserved"),
  v4("192.168.0.0/16", "private"),
  v4("198.18.0.0/15", "reserved"),
  v4("198.51.100.0/24", "documentation"),
  v4("203.0.113.0/24", "documentation"),
  v4("224.0.0.0/4", "multicast"),
  v4("240.0.0.0/4", "reserved"),
];

/** Refused IPv6 ranges, checked before the global-unicast rule. */
export const BLOCKED_V6: readonly Range[] = [
  v6("::/128", "unspecified"),
  v6("::1/128", "loopback"),
  v6("fd00:ec2::254/128", "metadata"),
  v6("fe80::/10", "link_local"),
  v6("fec0::/10", "private"),
  v6("fc00::/7", "unique_local"),
  v6("ff00::/8", "multicast"),
  v6("2001:db8::/32", "documentation"),
  v6("3fff::/20", "documentation"),
  v6("2001::/23", "reserved"),
  v6("5f00::/16", "reserved"),
];

const GLOBAL_UNICAST = v6("2000::/3", "reserved");
const MAPPED = v6("::ffff:0:0/96", "reserved");
const COMPATIBLE = v6("::/96", "reserved");
const NAT64 = v6("64:ff9b::/96", "reserved");
const SIX_TO_FOUR = v6("2002::/16", "reserved");

const inRange = (value: bigint, bits: number, r: Range): boolean => value >> BigInt(bits - r.prefix) === r.network >> BigInt(bits - r.prefix);

function judgeV4(value: bigint): AddressVerdict {
  for (const r of BLOCKED_V4) if (inRange(value, 32, r)) return { ok: false, reason: r.reason };
  return { ok: true, family: 4 };
}

function judgeV6(value: bigint): AddressVerdict {
  // The forms that carry an IPv4 address are judged by it, so ::ffff:127.0.0.1 is loopback.
  if (inRange(value, 128, MAPPED)) {
    const inner = judgeV4(value & V4_MAX);
    return inner.ok ? { ok: true, family: 6 } : inner;
  }
  // IPv4-compatible (::a.b.c.d, deprecated): named by the IPv4 address when that is refused, else refused as reserved.
  if (inRange(value, 128, COMPATIBLE) && value > 1n) {
    const inner = judgeV4(value & V4_MAX);
    return inner.ok ? { ok: false, reason: "reserved" } : inner;
  }
  if (inRange(value, 128, NAT64)) {
    const inner = judgeV4(value & V4_MAX);
    return inner.ok ? { ok: true, family: 6 } : inner;
  }
  if (inRange(value, 128, SIX_TO_FOUR)) {
    const inner = judgeV4((value >> 80n) & V4_MAX);
    return inner.ok ? { ok: true, family: 6 } : inner;
  }
  for (const r of BLOCKED_V6) if (inRange(value, 128, r)) return { ok: false, reason: r.reason };
  if (!inRange(value, 128, GLOBAL_UNICAST)) return { ok: false, reason: "reserved" };
  return { ok: true, family: 6 };
}

/** Whether a literal address may be connected to. Anything that is not a literal IPv4 or IPv6 address is refused. */
export function classifyAddress(address: string): AddressVerdict {
  const text = String(address ?? "").trim();
  if (text.includes(":")) {
    const v = parseIpv6(text);
    return v === null ? { ok: false, reason: "not_an_address" } : judgeV6(v);
  }
  const v = parseIpv4(text);
  return v === null ? { ok: false, reason: "not_an_address" } : judgeV4(v);
}

// ─── The webhook address ───

export const WEBHOOK_URL_MAX = 2048;

export type UrlRefusal = "bad_url" | "too_long" | "not_https" | "has_credentials" | "bad_port" | "private_name" | "blocked_address" | "unresolved";

export type UrlCheck = { ok: true; url: URL; host: string; literal: boolean } | { ok: false; reason: UrlRefusal };

const LOCAL_SUFFIXES = [".localhost", ".local", ".localdomain", ".internal", ".home.arpa", ".arpa", ".lan", ".intranet", ".corp", ".home", ".test", ".invalid", ".example"];
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/**
 * The address's shape, before any lookup: https, the standard port, no user name or password, at most 2048 characters, and a
 * host that is either a public literal address or a dotted DNS name that is not a local name. The fragment is dropped.
 */
export function checkWebhookUrl(input: unknown): UrlCheck {
  if (typeof input !== "string") return { ok: false, reason: "bad_url" };
  const text = input.trim();
  if (text === "") return { ok: false, reason: "bad_url" };
  if (text.length > WEBHOOK_URL_MAX) return { ok: false, reason: "too_long" };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: "bad_url" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "not_https" };
  if (url.username !== "" || url.password !== "") return { ok: false, reason: "has_credentials" };
  if (url.port !== "" && url.port !== "443") return { ok: false, reason: "bad_port" };
  url.hash = "";
  // The URL parser has already turned "0x7f.1", "2130706433" and similar into a dotted address, and lowered the host.
  const host = url.hostname;
  if (host === "") return { ok: false, reason: "bad_url" };
  if (host.startsWith("[")) {
    const verdict = classifyAddress(host);
    return verdict.ok ? { ok: true, url, host, literal: true } : { ok: false, reason: "blocked_address" };
  }
  if (parseIpv4(host) !== null) {
    return classifyAddress(host).ok ? { ok: true, url, host, literal: true } : { ok: false, reason: "blocked_address" };
  }
  const name = host.endsWith(".") ? host.slice(0, -1) : host;
  if (name === "localhost" || LOCAL_SUFFIXES.some((s) => name.endsWith(s))) return { ok: false, reason: "private_name" };
  const labels = name.split(".");
  if (labels.length < 2 || name.length > 253 || !labels.every((l) => LABEL.test(l))) return { ok: false, reason: "private_name" };
  if (/^\d+$/.test(labels[labels.length - 1] ?? "")) return { ok: false, reason: "bad_url" };
  return { ok: true, url, host: name, literal: false };
}

/** One address from node:dns lookup with `all: true`. */
export interface LookupAddress {
  address: string;
  family: number;
}

export type Lookup = (host: string) => Promise<readonly LookupAddress[]>;

export type Vetted = { ok: true; address: string; family: 4 | 6; host: string; url: URL; literal: boolean } | { ok: false; reason: UrlRefusal; detail?: AddressRefusal };

/**
 * Checks the address and resolves its host with `lookup` (node:dns lookup with all: true), refusing it when ANY resolved
 * address is not public: a name that answers with one public and one private address is refused. A literal address is not
 * looked up. Returns the first resolved address, to connect to directly.
 */
export async function vetWebhookUrl(input: unknown, lookup: Lookup): Promise<Vetted> {
  const shape = checkWebhookUrl(input);
  if (!shape.ok) return shape;
  if (shape.literal) {
    const bare = shape.host.replace(/^\[|\]$/g, "");
    const verdict = classifyAddress(bare);
    if (!verdict.ok) return { ok: false, reason: "blocked_address", detail: verdict.reason };
    return { ok: true, address: bare, family: bare.includes(":") ? 6 : 4, host: shape.host, url: shape.url, literal: true };
  }
  let found: readonly LookupAddress[];
  try {
    found = await lookup(shape.host);
  } catch {
    return { ok: false, reason: "unresolved" };
  }
  if (!Array.isArray(found) || found.length === 0) return { ok: false, reason: "unresolved" };
  for (const a of found) {
    const verdict = classifyAddress(a.address);
    if (!verdict.ok) return { ok: false, reason: "blocked_address", detail: verdict.reason };
  }
  const first = found[0] as LookupAddress;
  return { ok: true, address: first.address, family: first.address.includes(":") ? 6 : 4, host: shape.host, url: shape.url, literal: false };
}
