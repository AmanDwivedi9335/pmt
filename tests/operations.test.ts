import { beforeAll, afterAll, describe, it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../apps/api/src/app";
import { Db } from "../apps/api/src/db";
import { passwordHash } from "../apps/api/src/security";
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  "mongodb://127.0.0.1:27018/pmt_test?replicaSet=pmt&directConnection=true";
process.env.APP_ORIGIN = "http://localhost:3000";
let app: any,
  db: Db,
  agent: any,
  orgId: string,
  csrf: string,
  projectId: string,
  woId: string,
  itemId: string,
  materialId: string,
  engineer: any,
  engineerCsrf: string;
const unique = randomUUID();
function post(path: string, body: any = {}, key?: string) {
  const r = agent
    .post(`/api/v1/${path}`)
    .set("Origin", process.env.APP_ORIGIN)
    .set("x-csrf-token", csrf)
    .set("x-organization-id", orgId);
  if (key) r.set("idempotency-key", key);
  return r.send(body);
}
function get(path: string) {
  return agent.get(`/api/v1/${path}`).set("x-organization-id", orgId);
}
beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("Dedicated test database required");
  app = await createApp();
  db = app.get(Db);
  await db.loginAttempt.deleteMany();
  agent = request.agent(app.getHttpServer());
  const r = await agent
    .post("/api/v1/auth/register")
    .set("Origin", process.env.APP_ORIGIN)
    .send({
      email: `ops-${unique}@example.test`,
      name: "Operations",
      organization: "Operations test",
      password: "operations-test-secret-123",
    });
  expect(r.status).toBe(201);
  csrf = r.body.csrf;
  orgId = (await agent.get("/api/v1/auth/me")).body.memberships[0].orgId;
});
afterAll(async () => {
  await app?.close();
});
describe("phase 2 project vertical slice", () => {
  it("creates client, project, site, contacts, catalog, work order and BOQ", async () => {
    const client = await post("clients", { name: "Bagmane" });
    expect(client.status).toBe(201);
    const project = await post("projects", {
      name: "Bagmane Capital Tech Park",
      code: "BCTP",
      clientId: client.body.id,
      city: "Bangalore",
      siteLocation: { latitude: 30.001, longitude: 77.042 },
    });
    expect(project.status, JSON.stringify(project.body)).toBe(201);
    expect(project.body.budget).toBe("0");
    expect(project.body.siteLocation).toEqual({
      latitude: 30.001,
      longitude: 77.042,
    });
    projectId = project.body.id;
    const blankBudget = await post("projects", {
      name: "Budget pending",
      code: "BUDGET-PENDING",
      clientId: client.body.id,
      city: "Bangalore",
      budget: "",
    });
    expect(blankBudget.status).toBe(201);
    expect(blankBudget.body.budget).toBe("0");
    expect(
      (
        await post("projects", {
          name: "Invalid location",
          code: "INVALID-LOCATION",
          clientId: client.body.id,
          city: "Bangalore",
          siteLocation: { latitude: 91, longitude: 0 },
        })
      ).status,
    ).toBe(400);
    expect(
      (await post(`projects/${projectId}/sites`, { name: "Main site" })).status,
    ).toBe(201);
    expect(
      (
        await post(`projects/${projectId}/contacts`, {
          name: "Site Engineer",
          role: "Engineer in-charge",
        })
      ).status,
    ).toBe(201);
    const material = await post("materials", {
      sku: "BPG",
      name: "Bounce Pillar Guard",
      uom: "Nos",
      precision: 0,
    });
    expect(material.status).toBe(201);
    materialId = material.body.id;
    const wo = await post(`projects/${projectId}/work-orders`, {
      number: "4500016760",
    });
    woId = wo.body.id;
    const item = await post(`projects/${projectId}/work-orders/${woId}/items`, {
      materialId,
      ordered: "2600",
      supplyRate: "100",
      installationRate: "20",
      taxRate: "18",
      reason: "Initial contract",
    });
    expect(item.status, JSON.stringify(item.body)).toBe(201);
    itemId = item.body.id;
    expect(
      (await get(`projects/${projectId}`)).body.workOrders[0].items[0].ordered,
    ).toBe("2600");
  });
  it("enforces project workflow and preserves versions", async () => {
    expect(
      (
        await post(`projects/${projectId}/status`, {
          status: "CLOSED",
          version: 1,
          reason: "Invalid shortcut",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await post(`projects/${projectId}/status`, {
          status: "PLANNED",
          version: 1,
          reason: "Planning complete",
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await post(`projects/${projectId}/status`, {
          status: "ACTIVE",
          version: 1,
          reason: "Stale update",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await post(`projects/${projectId}/status`, {
          status: "ACTIVE",
          version: 2,
          reason: "Site mobilized",
        })
      ).status,
    ).toBe(201);
    expect(
      await db.workOrderRevision.count({ where: { workOrderId: woId } }),
    ).toBe(1);
    expect(
      (await post(`projects/${projectId}/work-orders/${woId}/approve`)).status,
    ).toBe(201);
  });
  it("restricts staff to assigned projects and forbids invoice approval", async () => {
    const role = await db.role.findUniqueOrThrow({
      where: { orgId_name: { orgId, name: "SITE_ENGINEER" } },
    });
    const user = await db.user.create({
      data: {
        name: "Engineer",
        email: `engineer-${unique}@example.test`,
        passwordHash: await passwordHash("engineer-test-secret-123"),
      },
    });
    const member = await db.membership.create({
      data: { orgId, userId: user.id, roleId: role.id },
    });
    engineer = request.agent(app.getHttpServer());
    const login = await engineer
      .post("/api/v1/auth/login")
      .set("Origin", process.env.APP_ORIGIN)
      .send({ email: user.email, password: "engineer-test-secret-123" });
    engineerCsrf = login.body.csrf;
    expect(
      (
        await engineer
          .get(`/api/v1/projects/${projectId}`)
          .set("x-organization-id", orgId)
      ).status,
    ).toBe(404);
    expect(
      (await post(`projects/${projectId}/members`, { membershipId: member.id }))
        .status,
    ).toBe(201);
    expect(
      (
        await engineer
          .get(`/api/v1/projects/${projectId}`)
          .set("x-organization-id", orgId)
      ).status,
    ).toBe(200);
    expect(
      (
        await engineer
          .post(`/api/v1/projects/${projectId}/work-orders/${woId}/approve`)
          .set("Origin", process.env.APP_ORIGIN)
          .set("x-csrf-token", engineerCsrf)
          .set("x-organization-id", orgId)
      ).status,
    ).toBe(403);
  });

  it("records one open site visit and limits project media to its engineer", async () => {
    const attendance = "workspace/site-attendance",
      point = { latitude: 30.001, longitude: 77.042, accuracy: 12 },
      departure = { latitude: 30.002, longitude: 77.044, accuracy: 16 },
      punch = (path: string, body: unknown) =>
        engineer
          .post(`/api/v1/${path}`)
          .set("Origin", process.env.APP_ORIGIN)
          .set("x-csrf-token", engineerCsrf)
          .set("x-organization-id", orgId)
          .send(body),
      current = () =>
        engineer.get(`/api/v1/${attendance}`).set("x-organization-id", orgId);

    expect((await get(attendance)).status).toBe(403);
    expect((await current()).body).toEqual({ visit: null });
    expect((await punch(attendance + "/punch-in", point)).status).toBe(400);
    const member = await db.membership.findFirstOrThrow({
      where: { orgId, user: { name: "Engineer" } },
    });
    async function stageArrivalPhoto() {
      const photo = await db.document.create({
        data: {
          orgId,
          projectId,
          createdBy: member.userId,
          punchPhoto: "IN",
          name: "arrival.jpg",
          mimeType: "image/jpeg",
          size: 1024,
          objectKey: randomUUID(),
        },
      });
      return photo.id;
    }
    async function queueScan(photoId: string) {
      await db.outbox.create({
        data: {
          orgId,
          kind: "SCAN",
          dedupeKey: `scan:${photoId}`,
          payload: { documentId: photoId },
        },
      });
    }
    const inPhotoId = await stageArrivalPhoto();
    const arrival = { ...point, projectId, photoId: inPhotoId };
    expect((await punch(attendance + "/punch-in", arrival)).status).toBe(409);
    expect((await current()).body).toEqual({ visit: null });
    expect(
      (await punch(attendance + "/punch-in", { ...arrival, latitude: 91 }))
        .status,
    ).toBe(400);
    expect(
      (
        await punch(attendance + "/punch-in", {
          ...arrival,
          projectId: randomUUID(),
        })
      ).status,
    ).toBe(403);
    await queueScan(inPhotoId);
    const punches = await Promise.all([
      punch(attendance + "/punch-in", arrival),
      punch(attendance + "/punch-in", arrival),
    ]);
    expect(punches.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);
    const visit = punches.find((response) => response.status === 201).body
      .visit;
    expect(visit.punchInLocation).toEqual({
      ...point,
      verification: {
        status: "WITHIN_SITE",
        distanceMeters: 0,
        radiusMeters: 100,
        site: { latitude: 30.001, longitude: 77.042 },
      },
    });
    expect(visit.punchProjectId).toBe(projectId);
    expect(visit.projectIds).toEqual([projectId]);
    expect((await current()).body.project.id).toBe(projectId);
    expect(Date.parse(visit.punchedInAt)).toBeGreaterThan(0);
    expect((await current()).body.visit).toEqual(visit);
    const projectLog = { visitId: visit.id, projectId };
    expect(
      (
        await punch(attendance + "/projects", {
          ...projectLog,
          projectId: randomUUID(),
        })
      ).status,
    ).toBe(403);
    for (let attempt = 0; attempt < 2; attempt++) {
      const recorded = await punch(attendance + "/projects", projectLog);
      expect(recorded.status).toBe(201);
      expect(recorded.body.visit.projectIds).toEqual([projectId]);
    }
    expect(
      (
        await punch(attendance + "/punch-out", {
          ...departure,
          visitId: randomUUID(),
        })
      ).status,
    ).toBe(409);

    const previous = { ...process.env };
    process.env.S3_ACCESS_KEY = "test-key";
    process.env.S3_SECRET_KEY = "test-secret";
    process.env.S3_BUCKET = "test-bucket";
    process.env.S3_PUBLIC_ENDPOINT = "http://127.0.0.1:9000";
    try {
      const upload = `projects/${projectId}/documents/upload`;
      const video = {
        name: "site.mp4",
        mimeType: "video/mp4",
        size: 12 * 1024 * 1024,
        siteVisitId: visit.id,
      };
      expect((await post(upload, video)).status).toBe(403);
      expect(
        (await punch(upload, { ...video, siteVisitId: randomUUID() })).status,
      ).toBe(409);
      expect(
        (await punch(`projects/${randomUUID()}/documents/upload`, video))
          .status,
      ).toBe(404);
      expect(
        (await punch(upload, { ...video, size: 51 * 1024 * 1024 })).status,
      ).toBe(400);
      for (const media of [
        video,
        { ...video, name: "site.jpg", mimeType: "image/jpeg", size: 1024 },
      ]) {
        const result = await punch(upload, media);
        expect(result.status).toBe(201);
        expect(
          await db.document.findUniqueOrThrow({
            where: { id: result.body.id },
          }),
        ).toMatchObject({ ...media, orgId, projectId, status: "QUARANTINED" });
      }

      const exit = { ...departure, visitId: visit.id };
      expect((await punch(attendance + "/punch-out", exit)).status).toBe(409);
      expect(
        (
          await punch(attendance + "/punch-out", {
            ...exit,
            photoId: inPhotoId,
          })
        ).status,
      ).toBe(409);
      const departurePhoto = {
        name: "departure.jpg",
        mimeType: "image/jpeg",
        size: 1024,
        punchPhoto: "OUT",
      };
      expect(
        (await punch(upload, { ...departurePhoto, mimeType: "video/mp4" }))
          .status,
      ).toBe(400);
      expect(
        (
          await punch(
            `projects/${randomUUID()}/documents/upload`,
            departurePhoto,
          )
        ).status,
      ).toBe(409);
      const staged = await punch(upload, departurePhoto);
      expect(staged.status).toBe(201);
      const outPhotoId = staged.body.id;
      const documents = `projects/${projectId}/documents`;
      expect((await get(documents)).body).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: outPhotoId })]),
      );
      await queueScan(outPhotoId);
      const out = await punch(attendance + "/punch-out", {
        ...exit,
        photoId: outPhotoId,
      });
      expect(out.status).toBe(201);
      expect(out.body.visit.punchProjectId).toBe(projectId);
      expect(out.body.visit.punchOutLocation).toMatchObject({
        ...departure,
        verification: {
          status: "OUTSIDE_SITE",
          radiusMeters: 100,
          site: { latitude: 30.001, longitude: 77.042 },
        },
      });
      expect(Date.parse(out.body.visit.punchedOutAt)).toBeGreaterThanOrEqual(
        Date.parse(visit.punchedInAt),
      );
      expect((await current()).body.visit).toEqual(out.body.visit);
      expect((await get(documents)).body).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: outPhotoId })]),
      );
      const attendanceDate = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Kolkata",
        dateStyle: "short",
      }).format(new Date(visit.punchedInAt));
      const report = await get(
        `organizations/attendance-report?period=daily&date=${attendanceDate}&projectId=${projectId}`,
      );
      expect(report.status).toBe(200);
      const reportVisit = report.body.rows
        .flatMap((row: { visits: { id: string }[] }) => row.visits)
        .find((row: { id: string }) => row.id === visit.id);
      expect(reportVisit).toMatchObject({
        punchProject: { id: projectId },
        files: expect.arrayContaining([
          expect.objectContaining({ id: inPhotoId, punchPhoto: "IN" }),
          expect.objectContaining({ id: outPhotoId, punchPhoto: "OUT" }),
        ]),
      });
      expect((await punch(upload, video)).status).toBe(409);
      expect(
        (
          await punch(attendance + "/punch-out", {
            ...departure,
            visitId: visit.id,
          })
        ).status,
      ).toBe(409);
      const legacy = await db.siteVisit.create({
        data: {
          orgId,
          membershipId: member.id,
          punchInLocation: point,
        },
      });
      expect(
        (
          await punch(attendance + "/punch-out", {
            ...departure,
            visitId: legacy.id,
          })
        ).status,
      ).toBe(201);
    } finally {
      for (const key of [
        "S3_ACCESS_KEY",
        "S3_SECRET_KEY",
        "S3_BUCKET",
        "S3_PUBLIC_ENDPOINT",
      ]) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });

  it("reports employee attendance by project in IST and counts received media once", async () => {
    const member = await db.membership.findFirstOrThrow({
      where: { orgId, user: { name: "Engineer" } },
    });
    const firstProject = await db.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    const secondProject = await db.project.create({
      data: {
        orgId,
        clientId: firstProject.clientId,
        name: "Second site",
        code: "SECOND-SITE",
        city: "Bangalore",
      },
    });
    const point = { latitude: 12.9716, longitude: 77.5946, accuracy: 10 };
    // 18:30 UTC is midnight on the next calendar day in India.
    const before = await db.siteVisit.create({
      data: {
        orgId,
        membershipId: member.id,
        punchedInAt: new Date("2025-05-31T18:29:59.999Z"),
        punchInLocation: point,
      },
    });
    const visit = await db.siteVisit.create({
      data: {
        orgId,
        membershipId: member.id,
        punchedInAt: new Date("2025-05-31T18:30:00Z"),
        punchedOutAt: new Date("2025-06-01T03:30:00Z"),
        punchInLocation: point,
        punchOutLocation: point,
        projectIds: [projectId],
      },
    });
    const open = await db.siteVisit.create({
      data: {
        orgId,
        membershipId: member.id,
        punchedInAt: new Date("2025-06-30T18:29:59.999Z"),
        punchInLocation: point,
        projectIds: [projectId],
      },
    });
    const attachments = await Promise.all(
      [
        {
          name: "Verified.jpg",
          mimeType: "image/jpeg",
          status: "CLEAN",
          projectId,
        },
        {
          name: "Authorized only.jpg",
          mimeType: "image/jpeg",
          status: "QUARANTINED",
          projectId,
        },
        {
          name: "Queued.mp4",
          mimeType: "video/mp4",
          status: "QUARANTINED",
          projectId: secondProject.id,
        },
        {
          name: "Rejected.jpg",
          mimeType: "image/jpeg",
          status: "REJECTED",
          projectId: secondProject.id,
        },
      ].map((file) =>
        db.document.create({
          data: {
            ...file,
            orgId,
            siteVisitId: visit.id,
            createdBy: member.userId,
            size: 16,
            objectKey: randomUUID(),
          },
        }),
      ),
    );
    const queued = await db.outbox.create({
      data: {
        orgId,
        kind: "SCAN",
        dedupeKey: `scan:${attachments[2].id}`,
        payload: { documentId: attachments[2].id },
      },
    });
    try {
      const daily =
        "organizations/attendance-report?period=daily&date=2025-06-01";
      const monthly =
        "organizations/attendance-report?period=monthly&date=2025-06-01";
      expect(
        (await engineer.get(`/api/v1/${daily}`).set("x-organization-id", orgId))
          .status,
      ).toBe(403);
      const response = await get(daily);
      expect(response.status).toBe(200);
      expect(response.body.totals).toMatchObject({
        visits: 1,
        open: 0,
        photos: 2,
        videos: 1,
        pending: 1,
        rejected: 1,
      });
      expect(response.body.rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            employee: expect.objectContaining({ name: "Operations" }),
            visits: [],
          }),
          expect.objectContaining({
            project: expect.objectContaining({ id: projectId }),
            visits: [
              expect.objectContaining({
                id: visit.id,
                punchOutLocation: point,
                files: [expect.objectContaining({ name: "Verified.jpg" })],
              }),
            ],
          }),
          expect.objectContaining({
            project: expect.objectContaining({ id: secondProject.id }),
            visits: [
              expect.objectContaining({
                id: visit.id,
                files: expect.arrayContaining([
                  expect.objectContaining({ name: "Queued.mp4" }),
                ]),
              }),
            ],
          }),
        ]),
      );
      const filtered = await get(
        `${monthly}&projectId=${projectId}&search=engineer`,
      );
      expect(filtered.status).toBe(200);
      expect(filtered.body.totals).toEqual({
        employees: 1,
        visits: 2,
        open: 1,
        photos: 1,
        videos: 0,
        pending: 0,
        rejected: 0,
      });
      expect(
        filtered.body.rows[0].visits.map((entry: { id: string }) => entry.id),
      ).toEqual([visit.id, open.id]);
      const unlinked = await get(
        "organizations/attendance-report?period=monthly&date=2025-05-01&projectId=unlinked&search=engineer",
      );
      expect(unlinked.body.rows[0].visits[0].id).toBe(before.id);
    } finally {
      await db.outbox.delete({ where: { id: queued.id } });
      await db.document.deleteMany({
        where: { id: { in: attachments.map(({ id }) => id) } },
      });
      await db.siteVisit.deleteMany({
        where: { id: { in: [before.id, visit.id, open.id] } },
      });
      await db.project.delete({ where: { id: secondProject.id } });
    }
  });
});
const tracker =
  "Project,BAGMANE CAPILTAL TEAH PARK\nLocation,Bangalore\nWork order,4500016760\n\nMaterial,Ordered Qty,Supplied Qty,Pending Supply,Installed at Site,Pending Installation,Supplied Billed Qty,Installation Billed Qty\nBounce Pillar Guard,2600,500,2100,192,2408,0,0";
describe("phase 3 historical import", () => {
  it("finds the header below metadata and imports confirmed openings without inventing events", async () => {
    const source = {
      fileName: "reference-fixture.csv",
      content: Buffer.from(tracker).toString("base64"),
    };
    const preview = await post(`projects/${projectId}/imports/preview`, source);
    expect(preview.status, JSON.stringify(preview.body)).toBe(201);
    expect(preview.body.headerRow).toBe(5);
    expect(preview.body.metadata[0].values[1]).toBe(
      "BAGMANE CAPILTAL TEAH PARK",
    );
    expect(preview.body.hasErrors).toBe(false);
    const confirmed = await post(`projects/${projectId}/imports/confirm`, {
      ...source,
      workOrderId: woId,
      asOf: "2026-01-01",
      confirmed: true,
      acceptedReceiptAssumption: true,
      acknowledgeWarnings: true,
    });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201);
    expect(await db.stockMovement.count({ where: { projectId } })).toBe(0);
    expect(await db.invoice.count({ where: { projectId } })).toBe(0);
    expect(
      (
        await db.openingBalance.findFirstOrThrow({
          where: { boqItemId: itemId },
        })
      ).installed.toString(),
    ).toBe("192");
    expect(
      (
        await post(`projects/${projectId}/imports/confirm`, {
          ...source,
          workOrderId: woId,
          asOf: "2026-01-01",
          confirmed: true,
          acceptedReceiptAssumption: true,
          acknowledgeWarnings: true,
        })
      ).status,
    ).toBe(409);
  });
  it("blocks inconsistent quantities and leaves no partial batch", async () => {
    const source = {
      fileName: "bad.csv",
      content: Buffer.from(tracker.replace("500,2100", "500,2000")).toString(
        "base64",
      ),
    };
    const preview = await post(`projects/${projectId}/imports/preview`, source);
    expect(preview.body.hasErrors).toBe(true);
    const before = await db.importBatch.count({ where: { projectId } });
    expect(
      (
        await post(`projects/${projectId}/imports/confirm`, {
          ...source,
          workOrderId: woId,
          asOf: "2026-01-01",
          confirmed: true,
          acceptedReceiptAssumption: true,
          acknowledgeWarnings: true,
        })
      ).status,
    ).toBe(409);
    expect(await db.importBatch.count({ where: { projectId } })).toBe(before);
  });
});
describe("phase 4 supply and immutable stock", () => {
  it("shows acceptance balances without invented stock movements", async () => {
    const b = (await get(`projects/${projectId}/balances`)).body[0];
    expect(b.pendingSupply).toBe("2100");
    expect(b.pendingInstallation).toBe("2408");
    expect(b.available).toBe("308");
  });
  it("records direct supply, damaged goods and delivery details without purchase orders", async () => {
    expect((await get(`projects/${projectId}/purchase-orders`)).status).toBe(
      404,
    );
    const key = randomUUID();
    const body = {
      boqItemId: itemId,
      quantity: "50",
      reference: "GR-001",
      details: {
        deliveryDate: "2026-10-01",
        suppliedBy: "Material supplier",
        receivedBy: "Site storekeeper",
        deliveryLocation: "Basement store",
        damaged: "10",
        rejected: "0",
        conditionNotes: "Ten damaged in transit",
      },
    };
    const receipt = await post(`projects/${projectId}/receipts`, body, key);
    expect(receipt.status, JSON.stringify(receipt.body)).toBe(201);
    expect(receipt.body.details.delivered).toBe("60");
    expect(
      (await post(`projects/${projectId}/receipts`, body, key)).body.id,
    ).toBe(receipt.body.id);
    expect(
      (await get(`projects/${projectId}/balances`)).body[0].available,
    ).toBe("358");
    expect(
      (await post(`projects/${projectId}/receipts`, body, randomUUID())).status,
    ).toBe(409);
    expect(
      (
        await post(
          `projects/${projectId}/receipts`,
          {
            ...body,
            reference: "FUTURE",
            details: { ...body.details, deliveryDate: "2099-01-01" },
          },
          randomUUID(),
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await post(
          `projects/${projectId}/receipts`,
          {
            ...body,
            reference: "NO-CONDITION",
            details: { ...body.details, conditionNotes: "" },
          },
          randomUUID(),
        )
      ).status,
    ).toBe(400);
    const ledger = await get(`projects/${projectId}/movements`);
    expect(
      ledger.body.find((r: any) => r.id === receipt.body.id).actorName,
    ).toBe("Operations");
  });
  it("makes receipt retries idempotent and rejects changed payloads with reused keys", async () => {
    const key = randomUUID(),
      body = { boqItemId: itemId, quantity: "100", reference: "DIRECT-001" };
    const r = await post(`projects/${projectId}/receipts`, body, key);
    expect(r.status).toBe(201);
    const retry = await post(`projects/${projectId}/receipts`, body, key);
    expect(retry.body.id).toBe(r.body.id);
    expect(
      (
        await post(
          `projects/${projectId}/receipts`,
          { ...body, quantity: "101" },
          key,
        )
      ).status,
    ).toBe(409);
    expect(
      await db.stockMovement.count({
        where: { projectId, reference: "receipt:DIRECT-001" },
      }),
    ).toBe(1);
  });
  it("records returns with a compensating ledger entry and prevents negative stock", async () => {
    expect(
      (
        await post(
          `projects/${projectId}/returns`,
          {
            boqItemId: itemId,
            quantity: "8",
            reference: "RETURN-1",
            reason: "Unused goods returned",
          },
          randomUUID(),
        )
      ).status,
    ).toBe(201);
    expect(
      (await get(`projects/${projectId}/balances`)).body[0].available,
    ).toBe("450");
    expect(
      (
        await post(
          `projects/${projectId}/returns`,
          {
            boqItemId: itemId,
            quantity: "451",
            reference: "RETURN-2",
            reason: "Excess return blocked",
          },
          randomUUID(),
        )
      ).status,
    ).toBe(409);
    const movement = await db.stockMovement.findFirstOrThrow({
      where: { projectId },
    });
    await expect(
      db.stockMovement.update({
        where: { id: movement.id },
        data: { quantity: "1" },
      }),
    ).rejects.toThrow();
  });
});
let approvedInstallation: any;
async function engineerPost(path: string, body: any, key = randomUUID()) {
  return engineer
    .post(`/api/v1/${path}`)
    .set("Origin", process.env.APP_ORIGIN)
    .set("x-csrf-token", engineerCsrf)
    .set("x-organization-id", orgId)
    .set("idempotency-key", key)
    .send(body);
}
async function verifiedReport(q: string) {
  const r = await engineerPost(`projects/${projectId}/installations`, {
    boqItemId: itemId,
    quantity: q,
    area: "Basement zone A",
    reportDate: "2026-10-01",
  });
  expect(r.status).toBe(201);
  expect(
    (
      await engineerPost(
        `projects/${projectId}/installations/${r.body.id}/transition`,
        { status: "SUBMITTED", version: 1 },
      )
    ).status,
  ).toBe(201);
  const v = await post(
    `projects/${projectId}/installations/${r.body.id}/transition`,
    { status: "VERIFIED", version: 2 },
    randomUUID(),
  );
  expect(v.status).toBe(201);
  return v.body;
}
describe("phase 5 installation approvals", () => {
  it("prevents concurrent approvals from overspending available stock", async () => {
    const a = await verifiedReport("300"),
      b = await verifiedReport("300");
    const results = await Promise.all(
      [a, b].map((r) =>
        post(
          `projects/${projectId}/installations/${r.id}/transition`,
          { status: "APPROVED", version: 3 },
          randomUUID(),
        ),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    approvedInstallation = results.find((r) => r.status === 201)!.body;
    expect(
      (await get(`projects/${projectId}/balances`)).body[0].available,
    ).toBe("150");
    const failed = [a, b].find((r) => r.id !== approvedInstallation.id);
    expect(
      (
        await post(
          `projects/${projectId}/installations/${failed.id}/transition`,
          { status: "REJECTED", version: 3 },
          randomUUID(),
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await post(
          `projects/${projectId}/installations/${failed.id}/transition`,
          {
            status: "REJECTED",
            version: 3,
            reason: "Not enough accepted stock",
          },
          randomUUID(),
        )
      ).status,
    ).toBe(201);
  });
  it("reverses approved work without changing its original consumption entry", async () => {
    expect(
      (
        await post(
          `projects/${projectId}/installations/${approvedInstallation.id}/transition`,
          {
            status: "REVERSED",
            version: 4,
            reason: "Correction following site review",
          },
          randomUUID(),
        )
      ).status,
    ).toBe(201);
    expect(
      (await get(`projects/${projectId}/balances`)).body[0].available,
    ).toBe("450");
    expect(
      await db.stockMovement.count({
        where: {
          projectId,
          reference: `installation:${approvedInstallation.id}`,
        },
      }),
    ).toBe(2);
    const opening = (
      await get(`projects/${projectId}/balances?asOf=2026-01-01`)
    ).body[0];
    expect(opening.available).toBe("308");
    expect(opening.installed).toBe("192");
  });
  it("approves additional installation through the required workflow", async () => {
    const report = await verifiedReport("40");
    const r = await post(
      `projects/${projectId}/installations/${report.id}/transition`,
      { status: "APPROVED", version: 3 },
      randomUUID(),
    );
    expect(r.status).toBe(201);
    expect(
      (await get(`projects/${projectId}/balances`)).body[0].installed,
    ).toBe("232");
  });
});
let issuedInvoice: any;
describe("phase 6 billing and payments", () => {
  it("blocks unauthorized invoice approval", async () => {
    expect(
      (
        await engineerPost(
          `projects/${projectId}/invoices/${randomUUID()}/issue`,
          {},
        )
      ).status,
    ).toBe(403);
  });
  it("atomically issues quantities once under competing issuance requests", async () => {
    const invoices = [];
    for (let n = 0; n < 2; n++) {
      const r = await post(
        `projects/${projectId}/invoices`,
        {
          number: `INV-${n}`,
          kind: "INSTALLATION",
          dueDate: "2026-10-15",
          lines: [{ boqItemId: itemId, quantity: "200" }],
        },
        randomUUID(),
      );
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      invoices.push(r.body);
    }
    const issued = await Promise.all(
      invoices.map((i) =>
        post(`projects/${projectId}/invoices/${i.id}/issue`, {}, randomUUID()),
      ),
    );
    expect(issued.map((r) => r.status).sort()).toEqual([201, 409]);
    issuedInvoice = issued.find((r) => r.status === 201)!.body;
    expect(issuedInvoice.total).toBe("4720");
    expect(
      (await get(`projects/${projectId}/balances`)).body[0]
        .installationUnbilled,
    ).toBe("32");
  });
  it("persists a partial payment and rejects over-allocation without partial writes", async () => {
    const body = {
        amount: "1000",
        reference: "UTR-001",
        receivedAt: "2026-10-20",
        allocations: [{ invoiceId: issuedInvoice.id, amount: "1000" }],
      },
      key = randomUUID();
    const payment = await post(`projects/${projectId}/payments`, body, key);
    expect(payment.status, JSON.stringify(payment.body)).toBe(201);
    expect(
      (await post(`projects/${projectId}/payments`, body, key)).body.id,
    ).toBe(payment.body.id);
    const invoice = (await get(`projects/${projectId}/invoices`)).body.find(
      (i: any) => i.id === issuedInvoice.id,
    );
    expect(invoice.paid).toBe("1000.00");
    expect(invoice.outstanding).toBe("3720.00");
    const before = await db.payment.count({ where: { projectId } });
    expect(
      (
        await post(
          `projects/${projectId}/payments`,
          {
            amount: "4000",
            reference: "UTR-002",
            receivedAt: "2026-10-20",
            allocations: [{ invoiceId: issuedInvoice.id, amount: "4000" }],
          },
          randomUUID(),
        )
      ).status,
    ).toBe(409);
    expect(await db.payment.count({ where: { projectId } })).toBe(before);
    expect(
      (
        await post(
          `projects/${projectId}/invoices/${issuedInvoice.id}/cancel`,
          { reason: "Cannot cancel paid invoice" },
          randomUUID(),
        )
      ).status,
    ).toBe(409);
  });
  it("prevents allocated installation reversal until financial corrections are resolved", async () => {
    const approved = await db.installation.findFirstOrThrow({
      where: { projectId, status: "APPROVED" },
    });
    expect(
      (
        await post(
          `projects/${projectId}/installations/${approved.id}/transition`,
          {
            status: "REVERSED",
            version: approved.version,
            reason: "Would invalidate invoice quantity",
          },
          randomUUID(),
        )
      ).status,
    ).toBe(409);
  });
});
describe("phase 7 collaboration and reporting", () => {
  it("persists tasks with optimistic versions and aggregates authorized live metrics", async () => {
    const task = await post(`projects/${projectId}/tasks`, {
      title: "Inspect basement installation",
      priority: "HIGH",
      dueDate: "2026-01-01",
    });
    expect(task.status).toBe(201);
    const update = await agent
      .patch(`/api/v1/projects/${projectId}/tasks/${task.body.id}`)
      .set("Origin", process.env.APP_ORIGIN)
      .set("x-csrf-token", csrf)
      .set("x-organization-id", orgId)
      .send({ version: 1, status: "IN_PROGRESS" });
    expect(update.status).toBe(200);
    expect(
      (
        await agent
          .patch(`/api/v1/projects/${projectId}/tasks/${task.body.id}`)
          .set("Origin", process.env.APP_ORIGIN)
          .set("x-csrf-token", csrf)
          .set("x-organization-id", orgId)
          .send({ version: 1, status: "DONE" })
      ).status,
    ).toBe(409);
    const reminder = await post(`projects/${projectId}/tasks`, {
      title: "Schedule the final inspection",
      dueDate: "2099-01-01",
    });
    expect(reminder.status).toBe(201);
    const dashboard = await get("dashboard");
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.totalProjects).toBe(2);
    expect(dashboard.body.orderValue).toBe("260000.00");
    expect(dashboard.body.invoiced).toBe("4720.00");
    expect(dashboard.body.outstanding).toBe("3720.00");
    expect(dashboard.body.overdueTasks).toBe(1);
    expect(dashboard.body.projects[0]).toMatchObject({
      id: projectId,
      attention: {
        outstanding: "3720.00",
        overdueTasks: [{ id: task.body.id, status: "IN_PROGRESS" }],
        upcomingTasks: [
          { id: reminder.body.id, title: "Schedule the final inspection" },
        ],
        unscheduledTasks: [],
      },
    });
  });
  it("lists a staff member's assigned work and only permits their own progress updates", async () => {
    const profile = await engineer.get("/api/v1/auth/me");
    const assigneeId = profile.body.user.id;
    const taskPath = `projects/${projectId}/tasks`;
    const assigned = await post(taskPath, {
      title: "Assigned inspection",
      assigneeId,
    });
    const unassigned = await post(taskPath, { title: "Unassigned inspection" });
    expect(assigned.status).toBe(201);
    expect(unassigned.status).toBe(201);
    expect(
      (
        await engineerPost(taskPath, {
          title: "Unauthorized assignment",
          assigneeId,
        })
      ).status,
    ).toBe(403);
    const list = await engineer
      .get("/api/v1/workspace/my-tasks")
      .set("x-organization-id", orgId);
    expect(list.status).toBe(200);
    expect(list.body.rows.map((task: { id: string }) => task.id)).toEqual([
      assigned.body.id,
    ]);
    const progress = (id: string, body: unknown) =>
      engineer
        .patch(`/api/v1/${taskPath}/${id}`)
        .set("Origin", process.env.APP_ORIGIN)
        .set("x-csrf-token", engineerCsrf)
        .set("x-organization-id", orgId)
        .send(body);
    expect(
      (
        await progress(unassigned.body.id, {
          status: "IN_PROGRESS",
          version: 1,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await progress(assigned.body.id, {
          status: "IN_PROGRESS",
          version: 1,
          assigneeId: null,
        })
      ).status,
    ).toBe(400);
    expect(
      (await progress(assigned.body.id, { status: "IN_PROGRESS", version: 1 }))
        .status,
    ).toBe(200);
    expect(
      (await progress(assigned.body.id, { status: "BLOCKED", version: 1 }))
        .status,
    ).toBe(409);
    expect(
      (await progress(assigned.body.id, { status: "DONE", version: 2 })).status,
    ).toBe(400);
    expect(
      (await progress(assigned.body.id, { status: "IN_REVIEW", version: 2 }))
        .status,
    ).toBe(200);
    expect(
      (await progress(assigned.body.id, { status: "BLOCKED", version: 3 }))
        .status,
    ).toBe(403);
    const review = await agent
      .patch(`/api/v1/${taskPath}/${assigned.body.id}`)
      .set("Origin", process.env.APP_ORIGIN)
      .set("x-csrf-token", csrf)
      .set("x-organization-id", orgId)
      .send({ status: "DONE", version: 3 });
    expect(review.status).toBe(200);
    expect(review.body.status).toBe("DONE");
  });
  it("exports real project quantities and billing to an Excel workbook", async () => {
    const response = await get(`projects/${projectId}/export`)
      .buffer(true)
      .parse((response: any, done: any) => {
        const chunks: Buffer[] = [];
        response.on("data", (c: Buffer) => chunks.push(c));
        response.on("end", () => done(null, Buffer.concat(chunks)));
      });
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("spreadsheetml");
    expect(response.headers["content-disposition"]).toContain("BCTP");
    expect(Buffer.isBuffer(response.body)).toBe(true);
    expect(response.body.subarray(0, 2).toString()).toBe("PK");
    const pdf = await get(`projects/${projectId}/export.pdf`)
      .buffer(true)
      .parse((response: any, done: any) => {
        const chunks: Buffer[] = [];
        response.on("data", (c: Buffer) => chunks.push(c));
        response.on("end", () => done(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe("%PDF-");
    expect(
      (
        await engineer
          .get(`/api/v1/projects/${projectId}/export`)
          .set("x-organization-id", orgId)
      ).status,
    ).toBe(403);
  });
  it("keeps quarantined documents private and rejects oversized files before storage authorization", async () => {
    const doc = await db.document.create({
      data: {
        orgId,
        projectId,
        name: "Inspection.pdf",
        objectKey: `${orgId}/quarantine/${randomUUID()}`,
        mimeType: "application/pdf",
        size: 100,
        createdBy: (await db.membership.findFirstOrThrow({ where: { orgId } }))
          .userId,
      },
    });
    expect(
      (await get(`projects/${projectId}/documents/${doc.id}/download`)).status,
    ).toBe(404);
    expect(
      (
        await post(`projects/${projectId}/documents/upload`, {
          name: "oversize.pdf",
          mimeType: "application/pdf",
          size: 11000000,
        })
      ).status,
    ).toBe(400);
  });
});
