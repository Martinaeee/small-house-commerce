import { describe, expect, it } from "vitest";
import type { GuestOrderShipment } from "./guestOrder";

/**
 * The guest shipment carries two separate trails: the business status
 * timeline (`tracking`) and the carrier's own J&T scans (`jtTracking`).
 * `jtTracking` is a flat, privacy-filtered row — description, location,
 * time and an optional courier phone — with no internal fields. The type
 * itself forbids internal fields; the assertions below check the shape the
 * storefront actually depends on.
 */
describe("GuestOrderShipment", () => {
  it("models J&T guest tracking as flat scan rows", () => {
    const shipment: GuestOrderShipment = {
      carrier: "SHIPDOC",
      trackingNumber: "JT-TEST-1",
      shippedAt: "2026-05-01T00:00:00Z",
      signedAt: null,
      tracking: [],
      jtTracking: [
        {
          description: "Out for delivery",
          location: "QUEZON CITY",
          at: "2026-05-09T01:57:32Z",
          courierPhone: "09000000000",
        },
        {
          description: "Arrived at hub",
          location: "METRO MANILA",
          at: "2026-05-08T00:00:00Z",
        },
      ],
    };
    expect(shipment.jtTracking).toHaveLength(2);
    expect(shipment.jtTracking?.[0]?.courierPhone).toBe("09000000000");
    expect(shipment.jtTracking?.[1]?.location).toBe("METRO MANILA");
    expect(shipment.jtTracking?.[1]?.courierPhone).toBeUndefined();
  });

  it("still types an older response without jtTracking", () => {
    const legacy: GuestOrderShipment = {
      carrier: "SHIPDOC",
      trackingNumber: "TRACK123",
      shippedAt: "2026-10-28T02:00:00.000Z",
      signedAt: null,
      tracking: [
        { status: "SHIPPED", at: "2026-10-28T02:00:00.000Z" },
        { status: "IN_TRANSIT", at: "2026-10-29T02:00:00.000Z" },
      ],
    };
    expect(legacy.jtTracking).toBeUndefined();
    expect(legacy.tracking).toHaveLength(2);
  });
});
