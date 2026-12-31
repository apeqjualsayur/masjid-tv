import { describe, expect, it } from "vitest";
import { BEACON_SRC, beaconAttributes, statusUrl } from "./analytics";

describe("Cloudflare Web Analytics beacon", () => {
  it("is off without a token", () => {
    expect(beaconAttributes(undefined)).toBeNull();
    expect(beaconAttributes("  ")).toBeNull();
  });

  it("uses the manual beacon with the token as JSON", () => {
    expect(beaconAttributes(" abc123 ")).toEqual({ src: BEACON_SRC, "data-cf-beacon": '{"token":"abc123"}' });
  });
});

describe("status page link", () => {
  it("is hidden until an https URL is set", () => {
    expect(statusUrl(undefined)).toBeNull();
    expect(statusUrl("")).toBeNull();
    expect(statusUrl("status.masjidview.my")).toBeNull();
    expect(statusUrl("javascript:alert(1)")).toBeNull();
    expect(statusUrl("https://status.masjidview.my")).toBe("https://status.masjidview.my");
  });
});
