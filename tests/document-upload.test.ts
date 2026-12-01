import {
  afterAll,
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
  document: { findFirst: vi.fn() },
  outbox: { findUnique: vi.fn() },
};
const security = { context: vi.fn(), project: vi.fn() };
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
    vi.clearAllMocks();
    security.context.mockResolvedValue({ orgId: "org", userId: "user" });
    security.project.mockResolvedValue({ id: projectId });
    db.document.findFirst.mockResolvedValue({ ...row });
    db.outbox.findUnique.mockResolvedValue(null);
    send.mockResolvedValue({});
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
  it("rejects files over 10 MiB before storage", async () => {
    expect((await upload(Buffer.alloc(10 * 1024 * 1024 + 1))).status).toBe(413);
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
});
