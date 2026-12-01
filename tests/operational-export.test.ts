import { PassThrough } from "node:stream";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const ExcelJS = createRequire(resolve("apps/api/package.json"))("exceljs");
import { expect, it, vi } from "vitest";
import { ReportsController } from "../apps/api/src/reports";

it("exports complete operational registers and separates site expenses from customer receipts", async () => {
  const at = new Date("2026-01-02T04:00:00Z");
  const material = { name: "Safety guard", uom: "Nos" };
  const movements = Array.from({ length: 101 }, (_, index) => ({
    effectiveAt: at,
    createdAt: at,
    boqItem: { material },
    kind: "RECEIPT",
    quantity: "0",
    reference: `DC-${index}`,
    actorId: "user",
    reason: "Transit damage",
    details: {
      delivered: "2",
      damaged: "2",
      suppliedBy: "Sender",
      receivedBy: "Storekeeper",
    },
  }));
  const db: any = {
    boqItem: { findMany: vi.fn().mockResolvedValue([]) },
    invoice: { findMany: vi.fn().mockResolvedValue([]) },
    stockMovement: { findMany: vi.fn().mockResolvedValue(movements) },
    installation: {
      findMany: vi.fn().mockResolvedValue([
        {
          reportDate: at,
          boqItem: { material },
          quantity: "1",
          area: "Tower A",
          notes: "Work done",
          status: "DRAFT",
          createdBy: "user",
          approvedBy: null,
          approvedAt: null,
          reason: null,
          details: {
            visitedBy: "Installer",
            amountPaid: "500",
            paidTo: "Contractor",
            paymentReference: "V-001",
            paymentPurpose: "Labour",
            pendingWork: "Upper floor",
          },
        },
      ]),
    },
    siteVisit: { findMany: vi.fn().mockResolvedValue([]) },
    payment: {
      findMany: vi.fn().mockResolvedValue([
        {
          receivedAt: at,
          reference: "UTR-001",
          amount: "1000",
          allocations: [{ invoice: { number: "INV-001" }, amount: "1000" }],
        },
      ]),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([{ id: "user", name: "Reporter" }]),
    },
    membership: { findMany: vi.fn().mockResolvedValue([]) },
    audit: { create: vi.fn() },
  };
  db.$transaction = (run: any) => run(db);
  const security: any = {
    context: vi.fn().mockResolvedValue({ orgId: "org", userId: "user" }),
    project: vi
      .fn()
      .mockResolvedValue({ name: "Project", code: "OPS", city: "Delhi" }),
  };
  const controller = new ReportsController(db, security, {} as any);
  const response: any = new PassThrough();
  response.setHeader = vi.fn();
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => chunks.push(chunk));
  await controller.export({} as any, "project", "2026-12-01", response);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.concat(chunks) as any);
  expect(workbook.getWorksheet("Supply ledger")?.rowCount).toBe(102);
  expect(
    workbook.getWorksheet("Supply ledger")?.getRow(2).getCell(6).value,
  ).toBe("0");
  expect(
    workbook.getWorksheet("Supply ledger")?.getRow(2).getCell(9).value,
  ).toBe("2");
  const installation = workbook.getWorksheet("Installation register")!;
  expect(installation.getRow(2).getCell(10).value).toBe("500");
  expect(installation.getRow(2).getCell(12).value).toBe("V-001");
  const receipts = workbook.getWorksheet("Customer receipts")!;
  expect(receipts.getRow(2).getCell(3).value).toBe("1000");
  expect(receipts.getRow(2).getCell(4).value).toBe("INV-001: 1000");
  expect(db.stockMovement.findMany.mock.calls[0][0]).not.toHaveProperty("take");
});
