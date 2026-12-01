import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runJob } from "../apps/api/src/jobs";
import { googleDrive } from "../apps/api/src/google-drive";
import type { Db } from "../apps/api/src/db";

const tx = {
  outbox: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
  document: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
};
const database = {
  outbox: { findFirst: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn(),
};
beforeEach(() => {
  vi.stubEnv("MALWARE_SCAN_URL", "");
  database.outbox.findFirst.mockResolvedValue({
    id: "job",
    kind: "SCAN",
    attempts: 0,
    payload: { documentId: "doc" },
  });
  database.outbox.updateMany.mockImplementation(async ({ data }) => {
    if (data.leaseToken)
      tx.outbox.findUniqueOrThrow.mockResolvedValue({
        leaseToken: data.leaseToken,
      });
    return { count: 1 };
  });
  database.$transaction.mockImplementation((fn) => fn(tx));
  tx.document.findUniqueOrThrow.mockResolvedValue({
    id: "doc",
    status: "QUARANTINED",
    objectKey: "gdrive:file:DOCUMENTS",
    mimeType: "application/pdf",
    size: 5,
  });
  vi.spyOn(googleDrive, "read").mockResolvedValue(Buffer.from("%PDF-"));
  vi.spyOn(googleDrive, "promote").mockResolvedValue("gdrive:ready:DOCUMENTS");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});
it("finishes existing pending verification jobs without an external scanner", async () => {
  await runJob(database as unknown as Db);
  expect(tx.document.update).toHaveBeenCalledWith({
    where: { id: "doc" },
    data: { status: "CLEAN", objectKey: "gdrive:ready:DOCUMENTS" },
  });
  expect(tx.outbox.update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ processedAt: expect.any(Date) }),
    }),
  );
});
it("rejects invalid content even when external scanning is disabled", async () => {
  vi.mocked(googleDrive.read).mockResolvedValue(Buffer.from("fake!"));
  await runJob(database as unknown as Db);
  expect(tx.document.update).toHaveBeenCalledWith({
    where: { id: "doc" },
    data: { status: "REJECTED" },
  });
  expect(googleDrive.promote).not.toHaveBeenCalled();
});
it("does not reprocess documents already completed through the API", async () => {
  tx.document.findUniqueOrThrow.mockResolvedValue({
    id: "doc",
    status: "CLEAN",
  });
  await runJob(database as unknown as Db);
  expect(googleDrive.read).not.toHaveBeenCalled();
  expect(tx.document.update).not.toHaveBeenCalled();
});
it("keeps documents pending when a configured scanner is unavailable", async () => {
  vi.stubEnv("MALWARE_SCAN_URL", "https://scanner.example/scan");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response("Unavailable", { status: 503 }),
  );
  await runJob(database as unknown as Db);
  expect(tx.document.update).not.toHaveBeenCalled();
  expect(tx.outbox.update).not.toHaveBeenCalled();
  expect(database.outbox.updateMany).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ attempts: { increment: 1 } }),
    }),
  );
});
