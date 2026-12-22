import dns from "node:dns";
import type { LookupAddress, LookupAllOptions } from "node:dns";
import net from "node:net";
import { Agent, fetch as undiciFetch, type Dispatcher, type RequestInit as UndiciRequestInit } from "undici";
import { AppError } from "../utils/errors";

export const MAX_REDIRECT_HOPS = 3;
export const MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MB

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

export type DnsLookupAll = (
  hostname: string,
  options: LookupAllOptions,
) => Promise<LookupAddress[]>;

export interface SafeFetchOptions {
  method?: "GET" | "HEAD" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  allowPrivateTargets?: boolean;
  maxRedirects?: number;
  maxResponseBytes?: number;
  lookup?: DnsLookupAll;
  fetchImpl?: (url: string, init: UndiciRequestInit) => Promise<Response>;
  createDispatcher?: (addresses: LookupAddress[], timeoutMs: number) => Dispatcher;
}

export interface SafeFetchResult {
  finalUrl: string;
  statusCode: number;
  headers: Headers;
  bodyBytes: Uint8Array;
  byteLength: number;
  redirectCount: number;
}

const IPV4_BLOCKED_CIDRS: Array<[number, number]> = [
  cidr4("0.0.0.0", 8), // "This" network / unspecified
  cidr4("10.0.0.0", 8), // RFC 1918 private
  cidr4("100.64.0.0", 10), // CGNAT / shared address space
  cidr4("127.0.0.0", 8), // Loopback
  cidr4("169.254.0.0", 16), // Link-local & cloud metadata (169.254.169.254)
  cidr4("172.16.0.0", 12), // RFC 1918 private
  cidr4("192.0.0.0", 24), // IETF protocol assignments
  cidr4("192.0.2.0", 24), // TEST-NET-1
  cidr4("192.88.99.0", 24), // 6to4 relay anycast
  cidr4("192.168.0.0", 16), // RFC 1918 private
  cidr4("198.18.0.0", 15), // Benchmarking
  cidr4("198.51.100.0", 24), // TEST-NET-2
  cidr4("203.0.113.0", 24), // TEST-NET-3
  cidr4("224.0.0.0", 4), // Multicast
  cidr4("240.0.0.0", 4), // Reserved & broadcast
];

function ipv4ToUint32(ip: string): number {
  const octets = ip.split(".").map((part) => Number(part));
  if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    throw new Error(`Invalid IPv4 address: ${ip}`);
  }
  return (((octets[0] << 24) >>> 0) + (octets[1] << 16) + (octets[2] << 8) + octets[3]) >>> 0;
}

function cidr4(baseIp: string, prefixLen: number): [number, number] {
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return [(ipv4ToUint32(baseIp) & mask) >>> 0, mask];
}

function isBlockedIpv4Number(ipNum: number): boolean {
  return IPV4_BLOCKED_CIDRS.some(([network, mask]) => ((ipNum & mask) >>> 0) === network);
}

function parseIpv6ToBigInt(rawIp: string): bigint {
  const zoneStripped = rawIp.split("%")[0].toLowerCase();
  const doubleColonParts = zoneStripped.split("::");
  if (doubleColonParts.length > 2) {
    throw new Error(`Invalid IPv6 address: ${rawIp}`);
  }

  const parseSegmentList = (segmentStr: string): number[] => {
    if (!segmentStr) return [];
    const tokens = segmentStr.split(":");
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.includes(".")) {
        if (i !== tokens.length - 1) {
          throw new Error(`Invalid IPv4-embedded IPv6 address: ${rawIp}`);
        }
        const v4 = ipv4ToUint32(token);
        groups.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        const value = Number.parseInt(token, 16);
        if (!/^[0-9a-f]{1,4}$/.test(token) || Number.isNaN(value)) {
          throw new Error(`Invalid IPv6 hextet: ${token}`);
        }
        groups.push(value);
      }
    }
    return groups;
  };

  const left = parseSegmentList(doubleColonParts[0]);
  const right = doubleColonParts.length === 2 ? parseSegmentList(doubleColonParts[1]) : [];
  const missing = 8 - (left.length + right.length);

  if (doubleColonParts.length === 1 && missing !== 0) {
    throw new Error(`Invalid IPv6 address length: ${rawIp}`);
  }
  if (doubleColonParts.length === 2 && missing < 0) {
    throw new Error(`Invalid IPv6 address length: ${rawIp}`);
  }

  const fullGroups = [...left, ...Array<number>(Math.max(0, missing)).fill(0), ...right];
  let result = 0n;
  for (const group of fullGroups) {
    result = (result << 16n) + BigInt(group);
  }
  return result;
}

function cidr6(baseIp: string, prefixLen: number): [bigint, bigint] {
  const shift = BigInt(128 - prefixLen);
  const allOnes = (1n << 128n) - 1n;
  const mask = prefixLen === 0 ? 0n : (allOnes << shift) & allOnes;
  return [parseIpv6ToBigInt(baseIp) & mask, mask];
}

const IPV6_BLOCKED_CIDRS: Array<[bigint, bigint]> = [
  cidr6("::", 96), // Unspecified (::), loopback (::1), and deprecated IPv4-compatible
  cidr6("64:ff9b::", 96), // NAT64
  cidr6("100::", 64), // Discard-only
  cidr6("2001::", 32), // Teredo
  cidr6("2001:db8::", 32), // Documentation
  cidr6("2002::", 16), // 6to4
  cidr6("fc00::", 7), // Unique local addresses (fc00::/7, fd00::/8)
  cidr6("fe80::", 10), // Link-local
  cidr6("fec0::", 10), // Deprecated site-local
  cidr6("ff00::", 8), // Multicast
];

/**
 * Returns true if an IPv4 or IPv6 address belongs to a loopback, private,
 * link-local, metadata, multicast, or reserved range.
 */
export function isBlockedIp(rawIp: string): boolean {
  const cleanIp = rawIp.replace(/^\[|\]$/g, "").split("%")[0].trim();
  const family = net.isIP(cleanIp);

  if (family === 4) {
    return isBlockedIpv4Number(ipv4ToUint32(cleanIp));
  }

  if (family === 6) {
    const addr = parseIpv6ToBigInt(cleanIp);
    // Check IPv4-mapped IPv6 addresses (::ffff:0:0/96) against IPv4 rules.
    const ipv4MappedPrefix = 0xffff00000000n;
    if ((addr >> 32n) === 0xffffn) {
      const embeddedIpv4 = Number(addr & 0xffffffffn) >>> 0;
      return isBlockedIpv4Number(embeddedIpv4);
    }
    void ipv4MappedPrefix;
    return IPV6_BLOCKED_CIDRS.some(([network, mask]) => (addr & mask) === network);
  }

  return true;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
]);

/**
 * Validates URL syntax, scheme (http/https), port (80/443 unless allowPrivateTargets),
 * and literal IP / localhost hostnames.
 */
export function validateTargetUrl(rawUrl: string, allowPrivateTargets = false): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError(400, "BLOCKED_TARGET", "Invalid target URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new AppError(400, "BLOCKED_TARGET", "Only http and https URLs are allowed");
  }

  if (parsed.username || parsed.password) {
    throw new AppError(400, "BLOCKED_TARGET", "Credentials in target URL are not allowed");
  }

  const effectivePort = parsed.port
    ? Number(parsed.port)
    : parsed.protocol === "https:"
      ? 443
      : 80;

  if (!Number.isInteger(effectivePort) || effectivePort < 1 || effectivePort > 65535) {
    throw new AppError(400, "BLOCKED_TARGET", "Invalid target port");
  }

  if (!allowPrivateTargets && effectivePort !== 80 && effectivePort !== 443) {
    throw new AppError(
      400,
      "BLOCKED_TARGET",
      "Only ports 80 and 443 are allowed for monitored targets",
    );
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) {
    throw new AppError(400, "BLOCKED_TARGET", "Target hostname is required");
  }

  if (!allowPrivateTargets) {
    if (
      BLOCKED_HOSTNAMES.has(hostname) ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal")
    ) {
      throw new AppError(400, "BLOCKED_TARGET", "Target hostname is blocked");
    }

    if (net.isIP(hostname) !== 0 && isBlockedIp(hostname)) {
      throw new AppError(400, "BLOCKED_TARGET", "Target IP address is blocked");
    }
  }

  return parsed;
}

const defaultDnsLookupAll: DnsLookupAll = async (hostname, options) => {
  return dns.promises.lookup(hostname, options);
};

async function resolveAndCheckHost(
  hostname: string,
  allowPrivateTargets: boolean,
  lookup: DnsLookupAll,
): Promise<LookupAddress[]> {
  const cleanHost = hostname.replace(/^\[|\]$/g, "");
  const ipFamily = net.isIP(cleanHost);

  if (ipFamily !== 0) {
    if (!allowPrivateTargets && isBlockedIp(cleanHost)) {
      throw new AppError(400, "BLOCKED_TARGET", "Target IP address is blocked");
    }
    return [{ address: cleanHost, family: ipFamily as 4 | 6 }];
  }

  let resolved: LookupAddress[];
  try {
    resolved = await lookup(cleanHost, { all: true, verbatim: true });
  } catch {
    throw new AppError(400, "BLOCKED_TARGET", "Unable to resolve target hostname");
  }

  if (!resolved || resolved.length === 0) {
    throw new AppError(400, "BLOCKED_TARGET", "Target hostname resolved to no addresses");
  }

  if (!allowPrivateTargets) {
    for (const entry of resolved) {
      if (isBlockedIp(entry.address)) {
        throw new AppError(
          400,
          "BLOCKED_TARGET",
          "Target hostname resolved to a blocked IP address",
        );
      }
    }
  }

  return resolved;
}

function createPinnedDispatcher(addresses: LookupAddress[], timeoutMs: number): Dispatcher {
  return new Agent({
    connect: {
      timeout: timeoutMs,
      lookup: (_hostname, options, callback) => {
        if (options && typeof options === "object" && "all" in options && options.all) {
          callback(null, addresses);
          return;
        }
        const first = addresses[0];
        callback(null, first.address, first.family);
      },
    },
  });
}

async function readResponseWithLimit(
  response: Response,
  maxResponseBytes: number,
): Promise<Uint8Array> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxResponseBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error("RESPONSE_TOO_LARGE");
    }
  }

  if (!response.body) {
    return new Uint8Array(0);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxResponseBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error("RESPONSE_TOO_LARGE");
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Fetches an external HTTP/HTTPS URL with full SSRF protections:
 * - http/https only, ports 80/443 (unless allowPrivateTargets=true)
 * - Blocks private/loopback/link-local/metadata/multicast/reserved IPv4 & IPv6
 * - Pins TCP connection to checked DNS addresses (stops DNS rebinding)
 * - Manual redirect handling with revalidation up to maxRedirects (default 3)
 * - Enforces timeout and 1 MB response cap
 */
export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const allowPrivateTargets = options.allowPrivateTargets ?? false;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECT_HOPS;
  const maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const lookup = options.lookup ?? defaultDnsLookupAll;
  const fetchImpl =
    options.fetchImpl ??
    ((url: string, init: UndiciRequestInit) => undiciFetch(url, init) as unknown as Promise<Response>);
  const dispatcherFactory = options.createDispatcher ?? createPinnedDispatcher;

  let currentUrl = validateTargetUrl(rawUrl, allowPrivateTargets).toString();
  let currentMethod = options.method ?? "GET";
  let currentBody = currentMethod === "POST" ? options.body : undefined;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsedUrl = validateTargetUrl(currentUrl, allowPrivateTargets);
    const checkedAddresses = await resolveAndCheckHost(
      parsedUrl.hostname,
      allowPrivateTargets,
      lookup,
    );

    const dispatcher = dispatcherFactory(checkedAddresses, timeoutMs);
    let response: Response;
    try {
      response = await fetchImpl(parsedUrl.toString(), {
        method: currentMethod,
        headers: options.headers,
        body: currentMethod === "POST" ? currentBody : undefined,
        redirect: "manual",
        dispatcher,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (REDIRECT_STATUS_CODES.has(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => undefined);

        if (!location) {
          throw new Error("REDIRECT_WITHOUT_LOCATION");
        }
        if (hop >= maxRedirects) {
          throw new Error("TOO_MANY_REDIRECTS");
        }

        const nextUrl = new URL(location, parsedUrl).toString();
        validateTargetUrl(nextUrl, allowPrivateTargets);

        if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === "POST")) {
          currentMethod = "GET";
          currentBody = undefined;
        }

        currentUrl = nextUrl;
        continue;
      }

      const bodyBytes = await readResponseWithLimit(response, maxResponseBytes);

      return {
        finalUrl: parsedUrl.toString(),
        statusCode: response.status,
        headers: response.headers,
        bodyBytes,
        byteLength: bodyBytes.byteLength,
        redirectCount: hop,
      };
    } finally {
      await dispatcher.close().catch(() => undefined);
    }
  }

  throw new Error("TOO_MANY_REDIRECTS");
}
