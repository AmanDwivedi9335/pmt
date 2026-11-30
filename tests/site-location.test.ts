import { describe, expect, it } from "vitest";
import { siteLocation, verifySiteLocation } from "../packages/shared/src/index";

describe("site attendance location comparison", () => {
  const site = { latitude: 30.001, longitude: 77.042 };
  it("requires a complete valid coordinate pair", () => {
    for (const point of [
      { latitude: 20 },
      { latitude: 91, longitude: 0 },
      { latitude: 0, longitude: -181 },
      { latitude: NaN, longitude: 0 },
    ])
      expect(siteLocation.safeParse(point).success).toBe(false);
    expect(siteLocation.parse({ latitude: 0, longitude: 0 })).toEqual({
      latitude: 0,
      longitude: 0,
    });
  });
  it("marks a precise reading at the client site as within the site radius", () => {
    expect(verifySiteLocation({ ...site, accuracy: 12 }, site)).toMatchObject({
      status: "WITHIN_SITE",
      distanceMeters: 0,
      site,
      radiusMeters: 100,
    });
  });
  it("marks distant readings as outside the radius", () => {
    const result = verifySiteLocation(
      { latitude: 30.002, longitude: 77.044, accuracy: 16 },
      site,
    );
    expect(result.status).toBe("OUTSIDE_SITE");
    expect(result.distanceMeters).toBeGreaterThan(200);
  });
  it("does not claim presence when GPS uncertainty overlaps the boundary", () => {
    expect(verifySiteLocation({ ...site, accuracy: 200 }, site).status).toBe(
      "UNCERTAIN",
    );
    expect(
      verifySiteLocation(
        { latitude: 30.002, longitude: 77.044, accuracy: 500 },
        site,
      ).status,
    ).toBe("UNCERTAIN");
  });
  it("handles unconfigured legacy projects", () => {
    expect(verifySiteLocation({ ...site, accuracy: 12 }, null)).toEqual({
      status: "UNCONFIGURED",
    });
  });
  it("handles the date line and poles", () => {
    expect(
      verifySiteLocation(
        { latitude: 0, longitude: 179.9999, accuracy: 1 },
        { latitude: 0, longitude: -179.9999 },
      ).status,
    ).toBe("WITHIN_SITE");
    expect(
      verifySiteLocation(
        { latitude: 90, longitude: 0, accuracy: 1 },
        { latitude: 90, longitude: 180 },
      ).status,
    ).toBe("WITHIN_SITE");
  });
});
