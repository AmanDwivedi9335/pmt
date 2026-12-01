import { test, expect } from "@playwright/test";
import { roleDefaults } from "../../packages/shared/src";

test("records supply and installation details and presents aligned billing", async ({
  page,
}) => {
  const material = {
    id: "material",
    name: "Safety guard",
    sku: "SG-01",
    uom: "Nos",
    precision: 0,
  };
  const item = {
    id: "item",
    itemType: "PRODUCT_SERVICE",
    material,
    workOrder: { number: "WO-01" },
  };
  const project = {
    id: "project",
    name: "Operations project",
    code: "OPS",
    city: "Delhi",
    status: "ACTIVE",
    client: { name: "Client" },
    workOrders: [
      { id: "wo", number: "WO-01", approvedAt: "2026-01-01", items: [item] },
    ],
  };
  const balance = {
    id: item.id,
    material: material.name,
    workOrderNumber: "WO-01",
    uom: "Nos",
    ordered: "100",
    supplied: "60",
    installed: "20",
    pendingSupply: "40",
    pendingInstallation: "80",
    available: "40",
    supplyUnbilled: "60",
    installationUnbilled: "20",
  };
  const movements: any[] = [];
  const reports: any[] = [];
  const submitted: Record<string, any> = {};
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1/", "");
    let json: any = [];
    if (path === "auth/me")
      json = {
        user: { id: "user", name: "Manager", email: "manager@example.test" },
        csrf: "csrf",
        memberships: [
          {
            orgId: "org",
            role: {
              name: "ORGANIZATION_ADMIN",
              permissions: roleDefaults.ORGANIZATION_ADMIN,
            },
            organization: { name: "Operations", currency: "INR" },
          },
        ],
      };
    if (path === "projects") json = { rows: [project], total: 1 };
    if (path === "dashboard")
      json = {
        projects: [],
        materials: [],
        today: "2026-12-01",
        totalProjects: 1,
        activeProjects: 1,
        delayedProjects: 0,
      };
    if (path === "projects/project") json = project;
    if (path.endsWith("/balances")) json = [balance];
    if (path.endsWith("/movements")) json = movements;
    if (path.endsWith("/installations")) json = reports;
    if (path.endsWith("/invoices"))
      json = [
        {
          id: "invoice",
          number: "INV-01",
          kind: "SUPPLY",
          status: "ISSUED",
          subtotal: "6000",
          tax: "1080",
          retention: "0",
          total: "7080",
          paid: "1000",
          outstanding: "6080",
          dueDate: "2026-12-15",
          issuedAt: "2026-12-01",
          lines: [{ quantity: "60", rate: "100", boqItem: item }],
        },
      ];
    if (path.endsWith("/payments"))
      json = [
        {
          amount: "1000",
          reference: "UTR-01",
          receivedAt: "2026-12-01",
          allocations: [
            { amount: "1000", invoice: { number: "INV-01", kind: "SUPPLY" } },
          ],
        },
      ];
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      submitted[path] = body;
      if (path.endsWith("/receipts"))
        movements.push({
          ...body,
          id: "delivery",
          boqItem: item,
          kind: "RECEIPT",
          effectiveAt: body.details.deliveryDate,
          createdAt: "2026-12-01",
          actorName: "Manager",
          reason: body.notes || "",
          details: { ...body.details, delivered: "62" },
        });
      if (path.endsWith("/installations"))
        reports.push({
          ...body,
          id: "report",
          boqItem: item,
          status: "DRAFT",
          version: 1,
          createdByName: "Manager",
          approvedByName: "—",
        });
      json = { id: "saved" };
    }
    await route.fulfill({
      status: request.method() === "POST" ? 201 : 200,
      contentType: "application/json",
      body: JSON.stringify(json),
    });
  });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Procurement", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Supply", exact: true })
    .click();
  await page.getByRole("combobox").last().selectOption(project.id);
  await page
    .getByRole("button", { name: "Record supply", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Material / BOQ item").selectOption(item.id);
  await dialog.getByLabel("Accepted quantity").fill("60");
  await dialog.getByLabel("Delivery / challan reference").fill("DC-01");
  await dialog.getByLabel("Delivery date").fill("2026-12-01");
  await dialog.getByLabel("Supplied by / sender").fill("Supplier A");
  await dialog.getByLabel("Received and checked by").fill("Storekeeper");
  await dialog.getByLabel("Delivery location / store").fill("Site store");
  await dialog.getByLabel("Damaged quantity").fill("2");
  await dialog.getByLabel("Condition / damage").fill("Transit damage");
  await dialog.getByRole("button", { name: "Confirm & save" }).click();
  await expect(dialog).not.toBeVisible();
  expect(submitted["projects/project/receipts"].details).toMatchObject({
    suppliedBy: "Supplier A",
    receivedBy: "Storekeeper",
    damaged: "2",
  });
  await expect(
    page.getByRole("cell", { name: "Supplier A", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Installation", exact: true })
    .click();
  await page.getByRole("button", { name: "New report", exact: true }).click();
  await dialog.getByLabel("Material", { exact: false }).selectOption(item.id);
  await dialog.getByLabel("Installed quantity").fill("20");
  await dialog.getByLabel("Floor / zone / area").fill("Tower A");
  await dialog.getByLabel("Progress date").fill("2026-12-01");
  await dialog
    .getByLabel("Site visitor / installer / team")
    .fill("Installer A");
  await dialog.getByLabel("Site payment made").fill("500");
  await dialog.getByLabel("Paid to", { exact: false }).fill("Contractor A");
  await dialog.getByLabel("Site payment / voucher reference").fill("V-01");
  await dialog.getByLabel("Payment purpose").fill("Labour");
  await dialog
    .getByLabel("Pending work / blockers")
    .fill("Upper floor pending");
  await dialog.getByRole("button", { name: "Confirm & save" }).click();
  await expect(dialog).not.toBeVisible();
  expect(submitted["projects/project/installations"].details).toMatchObject({
    visitedBy: "Installer A",
    amountPaid: "500",
    paymentReference: "V-01",
  });
  await expect(
    page.getByRole("cell", { name: "Upper floor pending", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Billing", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Billing eligibility by material" }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "UTR-01", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Retention", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", {
      name: "Safety guard: 60 Nos × ₹100.00",
      exact: true,
    }),
  ).toBeVisible();
});
