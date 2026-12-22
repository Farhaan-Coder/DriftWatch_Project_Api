import { afterEach, describe, expect, it, vi } from "vitest";
import { clearAccessToken, getAccessToken, setAccessToken } from "../auth/tokenStore";
import { apiFetch, refreshAccessToken } from "./api";

describe("tokenStore and single-flight refresh", () => {
  afterEach(() => {
    clearAccessToken();
    vi.restoreAllMocks();
  });

  it("stores access tokens strictly in memory", () => {
    expect(getAccessToken()).toBeNull();
    setAccessToken("tok_123");
    expect(getAccessToken()).toBe("tok_123");
    clearAccessToken();
    expect(getAccessToken()).toBeNull();
  });

  it("coalesces concurrent refreshAccessToken calls into a single HTTP request", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            accessToken: "fresh_token",
            user: {
              id: "u1",
              name: "Alex Rivera",
              email: "alex@example.com",
              githubConnected: false,
              googleConnected: false,
              createdAt: "2026-12-22T00:00:00.000Z",
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const [a, b, c] = await Promise.all([
      refreshAccessToken(),
      refreshAccessToken(),
      refreshAccessToken(),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a?.accessToken).toBe("fresh_token");
    expect(b?.accessToken).toBe("fresh_token");
    expect(c?.accessToken).toBe("fresh_token");
    expect(getAccessToken()).toBe("fresh_token");
  });

  it("retries once with refreshed token when API returns TOKEN_EXPIRED", async () => {
    setAccessToken("expired_token");

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: false,
            error: { code: "TOKEN_EXPIRED", message: "Access token expired" },
          }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              accessToken: "new_token",
              user: {
                id: "u1",
                name: "Alex Rivera",
                email: "alex@example.com",
                githubConnected: false,
                createdAt: "2026-12-22T00:00:00.000Z",
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { ok: true } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const data = await apiFetch<{ ok: boolean }>("/api/v1/protected-ping");
    expect(data).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(getAccessToken()).toBe("new_token");
  });
});
