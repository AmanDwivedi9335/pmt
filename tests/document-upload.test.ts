import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createRequire } from "node:module";
import request from "supertest";
import {
  CollaborationController,
  storage,
} from "../apps/api/src/collaboration";
import { Db } from "../apps/api/src/db";
import { Security } from "../apps/api/src/security";
import { googleDrive } from "../apps/api/src/google-drive";

const requireApi = createRequire(
  new URL("../apps/api/package.json", import.meta.url),
);
requireApi("reflect-metadata");
const { Module } = requireApi("@nestjs/common");
const { NestFactory } = requireApi("@nestjs/core");

const projectId = "64d9a9e5-02e0-4286-bdf0-4c763fbcf73b";
const documentId = "84d9a9e5-02e0-4286-bdf0-4c763fbcf73b";
const row = {
  id: documentId,
  orgId: "org",
  projectId,
  createdBy: "user",
  status: "QUARANTINED",
  objectKey: "private/work-order",
  mimeType: "application/pdf",
  size: 4,
};
const db = {
  project: { findFirstOrThrow: vi.fn() },
  document: { findFirst: vi.fn(), findMany: vi.fn() },
  outbox: { findUnique: vi.fn() },
  serial: vi.fn(),
};
const security = { context: vi.fn(), project: vi.fn() };
const tx = {
  document: { updateMany: vi.fn(), create: vi.fn() },
  outbox: { updateMany: vi.fn(), upsert: vi.fn() },
  audit: { create: vi.fn() },
};
@Module({
  controllers: [CollaborationController],
  providers: [
    { provide: Db, useValue: db },
    { provide: Security, useValue: security },
  ],
})
class UploadTestModule {}

describe("authenticated document content upload", () => {
  let app: any;
  const client = storage();
  const send = vi.spyOn(Object.getPrototypeOf(client), "send");
  beforeAll(async () => {
    app = await NestFactory.create(UploadTestModule, { logger: false });
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    send.mockRestore();
    client.destroy();
  });
  beforeEach(() => {
    vi.stubEnv("MALWARE_SCAN_URL", "");
    vi.clearAllMocks();
    send.mockReset();
    security.context.mockResolvedValue({ orgId: "org", userId: "user" });
    security.project.mockResolvedValue({ id: projectId });
    db.document.findFirst.mockResolvedValue({ ...row });
    db.outbox.findUnique.mockResolvedValue(null);
    send.mockResolvedValue({});
    db.serial.mockImplementation((fn) => fn(tx));
    tx.document.updateMany.mockResolvedValue({ count: 1 });
    db.project.findFirstOrThrow.mockResolvedValue({
      name: "Client site",
      code: "CLIENT",
    });
  });
  afterEach(() => vi.unstubAllEnvs());
  it("lists new and legacy work order categories without exposing storage keys", async () => {
    db.document.findMany.mockResolvedValue([
      { ...row, name: "Additional order.pdf", category: "WORK_ORDERS" },
      {
        ...row,
        name: "Drive order.pdf",
        category: null,
        objectKey: "gdrive:legacy:WORK_ORDERS",
      },
      { ...row, name: "Client work order - legacy.pdf", category: null },
      { ...row, name: "Other document.pdf", category: null },
    ]);
    const response = await request(app.getHttpServer()).get(
      `/projects/${projectId}/documents`,
    );
    expect(response.status).toBe(200);
    expect(response.body.map((doc: any) => doc.category)).toEqual([
      "WORK_ORDERS",
      "WORK_ORDERS",
      "WORK_ORDERS",
      "DOCUMENTS",
    ]);
    expect(response.body.every((doc: any) => !("objectKey" in doc))).toBe(true);
  });
  it("persists work order category independently of its storage key", async () => {
    vi.stubEnv("DOCUMENT_STORAGE_PROVIDER", "google-drive");
    tx.document.create.mockResolvedValue({ id: documentId });
    const allocate = vi
      .spyOn(googleDrive, "allocate")
      .mockResolvedValue("gdrive:new:WORK_ORDERS");
    try {
      const response = await request(app.getHttpServer())
        .post(`/projects/${projectId}/documents/upload`)
        .send({
          name: "Additional order.pdf",
          category: "WORK_ORDERS",
          mimeType: "application/pdf",
          size: 5,
        });
      expect(response.status).toBe(201);
      expect(tx.document.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ category: "WORK_ORDERS" }),
        }),
      );
    } finally {
      allocate.mockRestore();
    }
  });
  const complete = () =>
    request(app.getHttpServer()).post(
      `/projects/${projectId}/documents/${documentId}/complete`,
    );
  it("makes valid S3 uploads available without a scanner or queued job", async () => {
    db.document.findFirst.mockResolvedValue({ ...row, size: 5 });
    send.mockResolvedValueOnce({ ContentLength: 5, ContentType: row.mimeType });
    send.mockResolvedValueOnce({
      Body: { transformToByteArray: async () => Buffer.from("%PDF-") },
    });
    const response = await complete();
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ status: "CLEAN" });
    expect(tx.document.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          status: "CLEAN",
          objectKey: expect.stringContaining("/clean/"),
        },
      }),
    );
    expect(send.mock.calls[2][0].input.Body).toEqual(Buffer.from("%PDF-"));
    expect(tx.outbox.upsert).not.toHaveBeenCalled();
  });
  it("rejects disguised file content without marking it available", async () => {
    send.mockResolvedValueOnce({ ContentLength: 4, ContentType: row.mimeType });
    send.mockResolvedValueOnce({
      Body: { transformToByteArray: async () => Buffer.from("fake") },
    });
    expect((await complete()).status).toBe(400);
    expect(tx.document.updateMany).not.toHaveBeenCalled();
  });
  it("keeps scanner verification queued when a scanner is configured", async () => {
    vi.stubEnv("MALWARE_SCAN_URL", "https://scanner.example/scan");
    send.mockResolvedValueOnce({ ContentLength: 4, ContentType: row.mimeType });
    expect((await complete()).body.status).toBe("QUARANTINED");
    expect(tx.outbox.upsert).toHaveBeenCalled();
    expect(tx.document.updateMany).not.toHaveBeenCalled();
  });
  it("promotes existing pending Drive uploads without a scanner", async () => {
    db.document.findFirst.mockResolvedValue({
      ...row,
      size: 5,
      objectKey: "gdrive:pending:WORK_ORDERS",
    });
    const metadata = vi.spyOn(googleDrive, "metadata").mockResolvedValue({
      id: "pending",
      name: "order.pdf",
      mimeType: row.mimeType,
      size: "5",
    });
    const read = vi
      .spyOn(googleDrive, "read")
      .mockResolvedValue(Buffer.from("%PDF-"));
    const promote = vi
      .spyOn(googleDrive, "promote")
      .mockResolvedValue("gdrive:ready:WORK_ORDERS");
    try {
      expect((await complete()).body.status).toBe("CLEAN");
      expect(promote).toHaveBeenCalled();
      expect(tx.document.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: "CLEAN", objectKey: "gdrive:ready:WORK_ORDERS" },
        }),
      );
    } finally {
      metadata.mockRestore();
      read.mockRestore();
      promote.mockRestore();
    }
  });
  it("does not approve previously rejected files", async () => {
    db.document.findFirst.mockResolvedValue({ ...row, status: "REJECTED" });
    expect((await complete()).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
  });
  const upload = (
    bytes = Buffer.from("%PDF"),
    contentType = "application/pdf",
  ) =>
    request(app.getHttpServer())
      .post(`/projects/${projectId}/documents/${documentId}/content`)
      .attach("file", bytes, { filename: "order.pdf", contentType });

  it("stores multipart bytes using the API's private storage connection", async () => {
    expect((await upload()).status).toBe(201);
    expect(security.project).toHaveBeenCalledWith(expect.anything(), projectId);
    expect(db.document.findFirst).toHaveBeenCalledWith({
      where: { id: documentId, orgId: "org", projectId, createdBy: "user" },
    });
    expect(send.mock.calls[0][0].input).toMatchObject({
      Key: row.objectKey,
      Body: Buffer.from("%PDF"),
      ContentType: "application/pdf",
      ContentLength: 4,
    });
  });
  it("returns a recoverable storage error", async () => {
    send.mockRejectedValueOnce(new Error("connection refused"));
    const response = await upload();
    expect(response.status).toBe(503);
    expect(response.body.message).toContain("File storage is unavailable");
  });
  it.each([row.objectKey, "gdrive:reserved-id:WORK_ORDERS"])(
    "allows confirmation to be retried when metadata storage is unavailable (%s)",
    async (objectKey) => {
      db.document.findFirst.mockResolvedValue({ ...row, objectKey });
      send.mockRejectedValueOnce(new Error("connection refused"));
      const metadata = vi
        .spyOn(googleDrive, "metadata")
        .mockRejectedValue(new Error("Drive unavailable"));
      try {
        const response = await request(app.getHttpServer()).post(
          `/projects/${projectId}/documents/${documentId}/complete`,
        );
        expect(response.status).toBe(503);
        expect(response.body.message).toContain("Retry confirmation");
        expect(db.serial).not.toHaveBeenCalled();
      } finally {
        metadata.mockRestore();
      }
    },
  );
  it("does not queue a scan when uploaded metadata differs from the authorization", async () => {
    send.mockResolvedValueOnce({ ContentLength: 5, ContentType: row.mimeType });
    const response = await request(app.getHttpServer()).post(
      `/projects/${projectId}/documents/${documentId}/complete`,
    );
    expect(response.status).toBe(409);
    expect(db.serial).not.toHaveBeenCalled();
  });
  it("rejects missing or foreign upload authorizations", async () => {
    db.document.findFirst.mockResolvedValue(null);
    expect((await upload()).status).toBe(404);
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects size and MIME mismatches", async () => {
    expect((await upload(Buffer.from("too long"))).status).toBe(400);
    expect((await upload(Buffer.from("%PDF"), "image/png")).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects general documents over 10 MiB before storage", async () => {
    expect((await upload(Buffer.alloc(10 * 1024 * 1024 + 1))).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
  it("prevents replacement once a scan is queued or a file is clean", async () => {
    db.outbox.findUnique.mockResolvedValue({ id: "scan" });
    expect((await upload()).status).toBe(409);
    db.outbox.findUnique.mockResolvedValue(null);
    db.document.findFirst.mockResolvedValue({ ...row, status: "CLEAN" });
    expect((await upload()).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
  });
  it("routes Drive uploads using the document's backend even when the default changes", async () => {
    db.document.findFirst.mockResolvedValue({
      ...row,
      objectKey: "gdrive:reserved-id:WORK_ORDERS",
    });
    const driveUpload = vi
      .spyOn(googleDrive, "upload")
      .mockResolvedValue(undefined);
    try {
      expect((await upload()).status).toBe(201);
      expect(driveUpload).toHaveBeenCalledWith(
        "gdrive:reserved-id:WORK_ORDERS",
        Buffer.from("%PDF"),
        expect.objectContaining({
          projectName: "Client site",
          projectCode: "CLIENT",
        }),
      );
      expect(send).not.toHaveBeenCalled();
    } finally {
      driveUpload.mockRestore();
    }
  });
  it("returns verified Drive bytes only after project authorization", async () => {
    db.document.findFirst.mockResolvedValue({
      ...row,
      status: "CLEAN",
      objectKey: "gdrive:reserved-id:DOCUMENTS",
      name: "order.pdf",
    });
    const read = vi
      .spyOn(googleDrive, "read")
      .mockResolvedValue(Buffer.from("%PDF"));
    try {
      const response = await request(app.getHttpServer()).get(
        `/projects/${projectId}/documents/${documentId}/content`,
      );
      expect(response.status).toBe(200);
      expect(response.headers["content-disposition"]).toContain("order.pdf");
      expect(security.context).toHaveBeenCalledWith(
        expect.anything(),
        "project.view",
        projectId,
      );
      expect(db.document.findFirst.mock.calls[0][0].where).toMatchObject({
        orgId: "org",
        projectId,
        status: "CLEAN",
      });
    } finally {
      read.mockRestore();
    }
  });
});
