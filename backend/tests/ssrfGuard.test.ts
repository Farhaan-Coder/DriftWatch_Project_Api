import type { LookupAddress } from "node:dns";
import { describe, expect, it } from "vitest";
import type { Dispatcher } from "undici";
import { isBlockedIp, safeFetch, validateTargetUrl } from "../src/services/ssrfGuard";
import { AppError } from "../src/utils/errors";

function createFakeDispatcher(): Dispatcher {
  return {
    close: async () => undefined,
    destroy: async () => undefined,
    dispatch: () => false,
  } as unknown as Dispatcher;
}

describe("SSRF guard (PRD 9.1)", () => {
  it("blocks private, loopback, link-local, metadata, multicast, and reserved IPv4/IPv6 ranges", () => {
    expect(isBlockedIp("127.0.0.1")).toBe(true);
    expect(isBlockedIp("127.255.0.1")).toBe(true);
    expect(isBlockedIp("10.0.0.1")).toBe(true);
    expect(isBlockedIp("10.255.255.254")).toBe(true);
    expect(isBlockedIp("172.16.0.1")).toBe(true);
    expect(isBlockedIp("172.31.255.254")).toBe(true);
    expect(isBlockedIp("192.168.0.1")).toBe(true);
    expect(isBlockedIp("192.168.1.254")).toBe(true);
    expect(isBlockedIp("169.254.169.254")).toBe(true);
    expect(isBlockedIp("0.0.0.0")).toBe(true);
    expect(isBlockedIp("224.0.0.1")).toBe(true);
    expect(isBlockedIp("240.0.0.1")).toBe(true);

    // IPv6 loopback, ULA, link-local, multicast, IPv4-mapped
    expect(isBlockedIp("::1")).toBe(true);
    expect(isBlockedIp("::")).toBe(true);
    expect(isBlockedIp("::ffff:127.0.0.1")).toBe(true);
    expect(isBlockedIp("::ffff:169.254.169.254")).toBe(true);
    expect(isBlockedIp("fc00::1")).toBe(true);
    expect(isBlockedIp("fd12:3456:789a::1")).toBe(true);
    expect(isBlockedIp("fe80::1")).toBe(true);
    expect(isBlockedIp("ff02::1")).toBe(true);

    // Public IPs remain allowed
    expect(isBlockedIp("93.184.216.34")).toBe(false);
    expect(isBlockedIp("8.8.8.8")).toBe(false);
    expect(isBlockedIp("2606:4700:4700::1111")).toBe(false);
  });

  it("rejects literal private URLs, non-http(s) schemes, and non-80/443 ports", async () => {
    const blockedUrls = [
      "http://127.0.0.1/admin",
      "http://10.0.0.5/internal",
      "http://192.168.1.10/metrics",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "https://api.example.com:8443/v1/health",
      "http://api.example.com:8080/v1/health",
      "http://api.example.com:22/",
      "file:///etc/passwd",
      "ftp://example.com/file",
      "http://localhost/health",
    ];

    for (const url of blockedUrls) {
      expect(() => validateTargetUrl(url, false)).toThrowError(AppError);
      await expect(safeFetch(url, { allowPrivateTargets: false })).rejects.toMatchObject({
        code: "BLOCKED_TARGET",
      });
    }
  });

  it("blocks redirects that target a private IP address", async () => {
    const publicLookup = async (): Promise<LookupAddress[]> => [
      { address: "93.184.216.34", family: 4 },
    ];

    await expect(
      safeFetch("https://api.example.com/start", {
        allowPrivateTargets: false,
        lookup: publicLookup,
        createDispatcher: createFakeDispatcher,
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { Location: "http://169.254.169.254/latest/meta-data/" },
          }),
      }),
    ).rejects.toMatchObject({ code: "BLOCKED_TARGET" });

    // Redirecting via hostname that resolves to 127.0.0.1 is also blocked
    let hop = 0;
    await expect(
      safeFetch("https://public.example.com/start", {
        allowPrivateTargets: false,
        lookup: async (hostname) => {
          if (hostname === "public.example.com") {
            return [{ address: "93.184.216.34", family: 4 }];
          }
          return [{ address: "127.0.0.1", family: 4 }];
        },
        createDispatcher: createFakeDispatcher,
        fetchImpl: async () => {
          hop++;
          if (hop === 1) {
            return new Response(null, {
              status: 302,
              headers: { Location: "https://internal.example.com/secret" },
            });
          }
          return new Response("should not reach", { status: 200 });
        },
      }),
    ).rejects.toMatchObject({ code: "BLOCKED_TARGET" });
  });

  it("stops DNS rebinding by checking all addresses and pinning the checked IP", async () => {
    // Case 1: Host returns one public IP and one private IP -> immediately blocked
    await expect(
      safeFetch("https://dual.example.com/health", {
        allowPrivateTargets: false,
        lookup: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "10.0.0.1", family: 4 },
        ],
        createDispatcher: createFakeDispatcher,
      }),
    ).rejects.toMatchObject({ code: "BLOCKED_TARGET" });

    // Case 2: Rebinding DNS returns public IP first, then 127.0.0.1 on any subsequent call.
    // safeFetch must call lookup once and pass ONLY the checked public IP to createDispatcher.
    let lookupCalls = 0;
    const pinnedAddressesSeen: LookupAddress[][] = [];

    const res = await safeFetch("https://rebind.example.com/health", {
      allowPrivateTargets: false,
      lookup: async () => {
        lookupCalls++;
        if (lookupCalls === 1) {
          return [{ address: "93.184.216.34", family: 4 }];
        }
        return [{ address: "127.0.0.1", family: 4 }];
      },
      createDispatcher: (addresses) => {
        pinnedAddressesSeen.push(addresses);
        return createFakeDispatcher();
      },
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    });

    expect(res.statusCode).toBe(200);
    expect(lookupCalls).toBe(1);
    expect(pinnedAddressesSeen).toEqual([[{ address: "93.184.216.34", family: 4 }]]);
  });

  it("enforces max 3 redirect hops and 1 MB response cap", async () => {
    const publicLookup = async (): Promise<LookupAddress[]> => [
      { address: "93.184.216.34", family: 4 },
    ];

    await expect(
      safeFetch("https://loop.example.com/0", {
        allowPrivateTargets: false,
        lookup: publicLookup,
        createDispatcher: createFakeDispatcher,
        fetchImpl: async (url) => {
          const step = Number(new URL(url).pathname.slice(1)) + 1;
          return new Response(null, {
            status: 302,
            headers: { Location: `https://loop.example.com/${step}` },
          });
        },
      }),
    ).rejects.toThrow("TOO_MANY_REDIRECTS");

    await expect(
      safeFetch("https://huge.example.com/blob", {
        allowPrivateTargets: false,
        maxResponseBytes: 1024,
        lookup: publicLookup,
        createDispatcher: createFakeDispatcher,
        fetchImpl: async () => new Response("x".repeat(2048), { status: 200 }),
      }),
    ).rejects.toThrow("RESPONSE_TOO_LARGE");
  });
});
