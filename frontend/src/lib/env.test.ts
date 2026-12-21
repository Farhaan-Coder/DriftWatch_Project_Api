import { describe, expect, it } from "vitest";
import { getClientEnv, validateServerEnv } from "./env";

describe("frontend env validation", () => {
  it("uses safe defaults when optional variables are omitted", () => {
    expect(validateServerEnv({})).toEqual({
      API_INTERNAL_URL: "http://localhost:4000",
    });
    expect(getClientEnv({})).toEqual({
      NEXT_PUBLIC_APP_NAME: "DriftWatch",
    });
  });

  it("rejects an invalid API_INTERNAL_URL", () => {
    expect(() => validateServerEnv({ API_INTERNAL_URL: "not-a-url" })).toThrow(
      /Invalid frontend server environment/,
    );
  });
});
