import { beforeAll, afterAll, describe, it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../apps/api/src/app";
import { Db } from "../apps/api/src/db";

process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  "mongodb://127.0.0.1:27018/pmt_test?replicaSet=pmt&directConnection=true";
process.env.APP_ORIGIN = "http://localhost:3000";
let app: any,
  db: Db,
  agent: any,
  headers: any,
  project: any,
  order: any,
  item: any;
const baseItem = {
  ordered: "10",
  supplyRate: "100",
  installationRate: "20",
  taxRate: "18",
  itemType: "PRODUCT_SERVICE",
  description: "Supply and install as per client specification",
  itemCode: "A.01",
  hsnSac: "8531",
  location: "Tower A",
  notes: "Bill as measured",
  reason: "Initial client order",
};
function send(path: string, body: any, method = "post") {
  return agent[method](`/api/v1/${path}`)
    .set(headers)
    .set("idempotency-key", randomUUID())
    .send(body);
}
const itemPath = () => `projects/${project.id}/work-orders/${order.id}/items`;
beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("Dedicated test database required");
  app = await createApp();
  db = app.get(Db);
  agent = request.agent(app.getHttpServer());
  const registered = await agent
    .post("/api/v1/auth/register")
    .set("Origin", process.env.APP_ORIGIN)
    .send({
      email: `boq-${randomUUID()}@example.test`,
      name: "BOQ admin",
      organization: "BOQ QA",
      password: "boq-testing-password-123",
    });
  expect(registered.status).toBe(201);
  const me = (await agent.get("/api/v1/auth/me")).body;
  headers = {
    Origin: process.env.APP_ORIGIN,
    "x-csrf-token": me.csrf,
    "x-organization-id": me.memberships[0].orgId,
  };
  const client = await send("clients", { name: "BOQ client" });
  project = (
    await send("projects", {
      name: "BOQ project",
      code: "BOQ",
      city: "Delhi",
      clientId: client.body.id,
    })
  ).body;
  order = (
    await send(`projects/${project.id}/work-orders`, {
      number: "CLIENT-PO-001",
    })
  ).body;
});
afterAll(async () => {
  await app?.close();
});

describe("project BOQ item management", () => {
  it("creates a new catalog item and persists all project-specific billing details", async () => {
    const r = await send(itemPath(), {
      ...baseItem,
      material: {
        sku: "PANEL-01",
        name: "Alarm panel",
        category: "Electrical",
        uom: "Nos",
        precision: 0,
      },
      orderVersion: 1,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    item = r.body;
    const { reason: _reason, ...expected } = baseItem;
    expect(item).toMatchObject(expected);
    const saved = await db.boqItem.findUniqueOrThrow({
      where: { id: item.id },
      include: { material: true },
    });
    expect(saved.material).toMatchObject({ sku: "PANEL-01", uom: "Nos" });
    expect(saved.description).toBe(baseItem.description);
  });
  it("rejects duplicate order numbers and duplicate BOQ catalog items", async () => {
    expect(
      (
        await send(`projects/${project.id}/work-orders`, {
          number: order.number,
        })
      ).status,
    ).toBe(409);
    expect(
      (await send(itemPath(), { ...baseItem, materialId: item.materialId }))
        .status,
    ).toBe(409);
  });
  it("validates quantity precision, tax limits and service supply rates", async () => {
    for (const change of [
      { ordered: "1.5" },
      { taxRate: "101" },
      { itemType: "SERVICE", supplyRate: "1" },
    ]) {
      const r = await send(
        `${itemPath()}/${item.id}`,
        { ...baseItem, version: 1, ...change },
        "patch",
      );
      expect([400, 409]).toContain(r.status);
    }
    expect(
      (await db.boqItem.findUniqueOrThrow({ where: { id: item.id } })).version,
    ).toBe(1);
  });
  it("updates an approved order with a revision and requires reapproval", async () => {
    expect(
      (
        await send(`projects/${project.id}/work-orders/${order.id}/approve`, {
          version: 2,
        })
      ).status,
    ).toBe(201);
    const r = await send(
      `${itemPath()}/${item.id}`,
      {
        ...baseItem,
        ordered: "12",
        supplyRate: "110",
        version: 1,
        orderVersion: 3,
        reason: "Client variation CV-01",
      },
      "patch",
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    item = r.body;
    const savedOrder = await db.workOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: { revisions: true },
    });
    expect(savedOrder.approvedAt).toBeNull();
    expect(savedOrder.version).toBe(4);
    expect(
      savedOrder.revisions.find((r) => r.reason === "Client variation CV-01")
        ?.snapshot,
    ).toMatchObject({
      approvedAt: expect.any(String),
      items: [expect.objectContaining({ ordered: "10", supplyRate: "100" })],
    });
    expect(
      (
        await send(`projects/${project.id}/work-orders/${order.id}/approve`, {
          version: 3,
        })
      ).status,
    ).toBe(409);
  });
  it("rejects stale edits and items outside the selected work order", async () => {
    expect(
      (
        await send(
          `${itemPath()}/${item.id}`,
          { ...baseItem, version: 1 },
          "patch",
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await send(
          `${itemPath()}/${randomUUID()}`,
          { ...baseItem, version: 1 },
          "patch",
        )
      ).status,
    ).toBe(404);
  });
  it("blocks quantity reductions once progress is recorded", async () => {
    await db.installation.create({
      data: {
        orgId: headers["x-organization-id"],
        projectId: project.id,
        boqItemId: item.id,
        quantity: "2",
        area: "Tower A",
        reportDate: new Date("2026-10-01"),
        createdBy: randomUUID(),
      },
    });
    const r = await send(
      `${itemPath()}/${item.id}`,
      { ...baseItem, ordered: "8", version: item.version },
      "patch",
    );
    expect(r.status).toBe(409);
  });
  it("supports service progress approval and billing without a goods receipt", async () => {
    const r = await send(itemPath(), {
      ...baseItem,
      itemType: "SERVICE",
      ordered: "2",
      supplyRate: "0",
      installationRate: "100",
      material: { sku: "COMMISSION", name: "Commissioning", uom: "Job" },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const service = r.body;
    await db.project.update({
      where: { id: project.id },
      data: { status: "ACTIVE" },
    });
    expect(
      (await send(`projects/${project.id}/work-orders/${order.id}/approve`, {}))
        .status,
    ).toBe(201);
    const progress = await db.installation.create({
      data: {
        orgId: headers["x-organization-id"],
        projectId: project.id,
        boqItemId: service.id,
        quantity: "2",
        area: "Tower A",
        reportDate: new Date("2026-10-01"),
        createdBy: randomUUID(),
        status: "VERIFIED",
      },
    });
    const approval = await send(
      `projects/${project.id}/installations/${progress.id}/transition`,
      { status: "APPROVED", version: 1 },
    );
    expect(approval.status, JSON.stringify(approval.body)).toBe(201);
    const invoice = await send(`projects/${project.id}/invoices`, {
      number: "SERVICE-01",
      kind: "INSTALLATION",
      dueDate: "2026-12-31",
      lines: [{ boqItemId: service.id, quantity: "2" }],
    });
    expect(invoice.status, JSON.stringify(invoice.body)).toBe(201);
    expect(invoice.body.total).toBe("236");
    const excess = await db.installation.create({
      data: {
        orgId: headers["x-organization-id"],
        projectId: project.id,
        boqItemId: service.id,
        quantity: "1",
        area: "Tower A",
        reportDate: new Date("2026-10-01"),
        createdBy: randomUUID(),
        status: "VERIFIED",
      },
    });
    expect(
      (
        await send(
          `projects/${project.id}/installations/${excess.id}/transition`,
          { status: "APPROVED", version: 1 },
        )
      ).status,
    ).toBe(409);
    const balance = (
      await agent.get(`/api/v1/projects/${project.id}/balances`).set(headers)
    ).body.find((b: any) => b.id === service.id);
    expect(balance).toMatchObject({
      available: "0",
      supplyUnbilled: "0",
      installed: "2",
    });
    const revised = await send(
      `${itemPath()}/${service.id}`,
      {
        ...baseItem,
        itemType: "SERVICE",
        ordered: "2",
        supplyRate: "0",
        installationRate: "150",
        version: 1,
        reason: "Revised rate for future invoices",
      },
      "patch",
    );
    expect(revised.status).toBe(200);
    const original = await db.invoice.findUniqueOrThrow({
      where: { id: invoice.body.id },
      include: { lines: true },
    });
    expect(original.total).toBe("236");
    expect(original.lines[0].rate).toBe("100");
  });
  it("locks historical projects", async () => {
    await db.project.update({
      where: { id: project.id },
      data: { status: "CLOSED" },
    });
    expect(
      (
        await send(
          `${itemPath()}/${item.id}`,
          { ...baseItem, version: item.version },
          "patch",
        )
      ).status,
    ).toBe(409);
    expect(
      (await send(`projects/${project.id}/work-orders`, { number: "NEW" }))
        .status,
    ).toBe(409);
  });
});
