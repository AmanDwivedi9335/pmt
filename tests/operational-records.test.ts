import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { OperationsController } from "../apps/api/src/operations";

function setup() {
  const ctx = {
    orgId: randomUUID(),
    userId: randomUUID(),
    permissions: ["installation.create", "stock.create"],
  };
  const tx = {
    stockMovement: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi
        .fn()
        .mockImplementation(async ({ data }) => ({
          id: randomUUID(),
          ...data,
        })),
    },
    installation: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi
        .fn()
        .mockImplementation(async ({ data }) => ({
          id: randomUUID(),
          ...data,
        })),
    },
    siteVisit: { findFirst: vi.fn().mockResolvedValue(null) },
    membership: {
      findFirst: vi.fn().mockResolvedValue({ userId: ctx.userId }),
    },
    audit: { create: vi.fn() },
  };
  const ops = {
    writable: vi
      .fn()
      .mockResolvedValue({
        id: randomUUID(),
        itemType: "PRODUCT_SERVICE",
        material: { precision: 0 },
      }),
    balance: vi.fn().mockResolvedValue({ supplied: "5", ordered: "20" }),
    idempotent: vi
      .fn()
      .mockImplementation(async (_ctx, _req, _body, _key, run) => run(tx)),
  };
  const security = { context: vi.fn().mockResolvedValue(ctx) };
  const controller = new OperationsController(
    {} as any,
    security as any,
    ops as any,
  );
  return { controller, tx, ops, ctx };
}

describe("direct operational records", () => {
  const projectId = randomUUID();
  const supply = {
    boqItemId: randomUUID(),
    quantity: "0",
    reference: "DC-001",
    details: {
      deliveryDate: "2026-01-02",
      suppliedBy: "Sender",
      receivedBy: "Storekeeper",
      deliveryLocation: "Site store",
      damaged: "2",
      conditionNotes: "Transit damage",
    },
  };
  const report = {
    boqItemId: randomUUID(),
    quantity: "1",
    area: "Tower A",
    reportDate: "2026-01-02",
    details: {
      visitedBy: "Installer",
      amountPaid: "500",
      paidTo: "Contractor",
      paymentReference: "V-001",
      paymentPurpose: "Labour",
    },
  };

  it("records a wholly damaged delivery without increasing stock", async () => {
    const { controller, tx } = setup();
    const row = await controller.receipt({} as any, projectId, supply);
    expect(row.quantity).toBe("0");
    expect(row.details.delivered).toBe("2");
    expect(row.effectiveAt.toISOString()).toBe("2026-01-01T18:30:00.000Z");
    expect(tx.audit.create).toHaveBeenCalledOnce();
  });

  it("rejects service deliveries and over-supply before a ledger write", async () => {
    const { controller, tx, ops } = setup();
    ops.writable.mockResolvedValueOnce({
      id: randomUUID(),
      itemType: "SERVICE",
      material: { precision: 0 },
    });
    await expect(
      controller.receipt({} as any, projectId, supply),
    ).rejects.toThrow("Services cannot");
    await expect(
      controller.receipt({} as any, projectId, { ...supply, quantity: "16" }),
    ).rejects.toThrow("exceeds approved");
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
  });

  it("rejects future and duplicate deliveries before writing", async () => {
    const { controller, tx } = setup();
    await expect(
      controller.receipt({} as any, projectId, {
        ...supply,
        details: { ...supply.details, deliveryDate: "2099-01-01" },
      }),
    ).rejects.toThrow("future");
    tx.stockMovement.findFirst.mockResolvedValueOnce({ id: randomUUID() });
    await expect(
      controller.receipt({} as any, projectId, supply),
    ).rejects.toThrow("already exists");
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
  });

  it("prevents case-insensitive duplicate site vouchers across reports", async () => {
    const { controller, tx } = setup();
    tx.installation.findMany.mockResolvedValueOnce([
      { details: { paymentReference: "v-001" } },
    ]);
    await expect(
      controller.create({} as any, projectId, report),
    ).rejects.toThrow("already recorded");
    expect(tx.installation.create).not.toHaveBeenCalled();
  });

  it("rejects attendance from another project or another installer", async () => {
    const { controller, tx } = setup();
    const linked = {
      ...report,
      details: { ...report.details, siteVisitId: randomUUID() },
    };
    await expect(
      controller.create({} as any, projectId, linked),
    ).rejects.toThrow("does not belong");
    tx.siteVisit.findFirst.mockResolvedValueOnce({
      membershipId: randomUUID(),
      punchedInAt: new Date("2026-01-02T04:00:00Z"),
      punchedOutAt: new Date("2026-01-02T12:00:00Z"),
    });
    tx.membership.findFirst.mockResolvedValueOnce({ userId: randomUUID() });
    await expect(
      controller.create({} as any, projectId, linked),
    ).rejects.toThrow("your own attendance");
    expect(tx.installation.create).not.toHaveBeenCalled();
  });
});
