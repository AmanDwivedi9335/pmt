import { describe, expect, it } from "vitest";
import {
  installationDetails,
  supplyDetails,
} from "../apps/api/src/operational-details";

describe("operational detail validation", () => {
  const delivery = {
    deliveryDate: "2026-10-01",
    suppliedBy: "Sender",
    receivedBy: "Storekeeper",
    deliveryLocation: "Site store",
  };
  it("requires delivery accountability and an explanation for damaged or rejected goods", () => {
    expect(
      supplyDetails.safeParse({ ...delivery, receivedBy: " " }).success,
    ).toBe(false);
    expect(supplyDetails.safeParse({ ...delivery, damaged: "2" }).success).toBe(
      false,
    );
    expect(
      supplyDetails.safeParse({
        ...delivery,
        rejected: "0.5",
        conditionNotes: "Wrong specification",
      }).success,
    ).toBe(true);
    expect(
      supplyDetails.safeParse({ ...delivery, damaged: "-1" }).success,
    ).toBe(false);
    expect(
      supplyDetails.safeParse({ ...delivery, deliveryDate: "2026-02-30" })
        .success,
    ).toBe(false);
  });
  it("requires complete payment details only when money was paid", () => {
    expect(
      installationDetails.safeParse({ visitedBy: "Installer" }).success,
    ).toBe(true);
    expect(
      installationDetails.safeParse({
        visitedBy: "Installer",
        amountPaid: "500",
      }).success,
    ).toBe(false);
    expect(
      installationDetails.safeParse({
        visitedBy: "Installer",
        amountPaid: "500",
        paidTo: "Contractor",
        paymentReference: "V-001",
        paymentPurpose: "Installation labour",
      }).success,
    ).toBe(true);
    expect(
      installationDetails.safeParse({
        visitedBy: "Installer",
        amountPaid: "-500",
      }).success,
    ).toBe(false);
  });
});
