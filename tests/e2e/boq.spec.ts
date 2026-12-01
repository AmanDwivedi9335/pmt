import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("adds, revises and approves billable project products and services", async ({
  page,
}) => {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const registered = await page.request.post("/api/v1/auth/register", {
    headers: { Origin: origin },
    data: {
      email: `boq-ui-${randomUUID()}@example.test`,
      name: "BOQ administrator",
      organization: "BOQ browser QA",
      password: "boq-browser-testing-123",
    },
  });
  expect(registered.status()).toBe(201);
  const me = await (await page.request.get("/api/v1/auth/me")).json();
  const headers = {
    Origin: origin,
    "x-csrf-token": me.csrf,
    "x-organization-id": me.memberships[0].orgId,
  };
  const client = await (
    await page.request.post("/api/v1/clients", {
      headers,
      data: { name: "BOQ client" },
    })
  ).json();
  const project = await (
    await page.request.post("/api/v1/projects", {
      headers,
      data: {
        name: "BOQ test project",
        code: "BOQ-UI",
        city: "Delhi",
        clientId: client.id,
      },
    })
  ).json();
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Projects", exact: true })
    .click();
  await page.getByText("BOQ test project", { exact: true }).click();
  await page.getByRole("button", { name: "BOQ", exact: true }).click();
  await page
    .getByRole("button", { name: "New work order", exact: true })
    .click();
  await page.getByLabel("Order / PO number").fill("CLIENT-PO-01");
  await page.getByRole("button", { name: "Create & add items" }).click();
  await page.getByLabel("Item type").selectOption("PRODUCT");
  await page.getByLabel("Product / service name").fill("Fire alarm panel");
  await page.getByLabel("SKU / catalog code").fill("FA-01");
  await page
    .getByLabel("Description & specification")
    .fill("Addressable fire alarm panel, supply as per specification");
  await page.getByLabel("Ordered quantity").fill("10");
  await page.getByLabel("Supply rate per unit").fill("100");
  await page.getByLabel("BOQ / client line reference").fill("A.01");
  await page.getByLabel("HSN / SAC code").fill("8531");
  await page.getByLabel("Reason for addition").fill("Initial client PO scope");
  await expect(page.getByText("₹1,180.00", { exact: true })).toBeVisible();
  await page.screenshot({
    path: ".local/boq-tests/form-desktop.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Save & add another" }).click();
  await expect(page.getByLabel("Product / service name")).toHaveValue("");
  await page.getByLabel("Item type").selectOption("SERVICE");
  await page.getByLabel("Product / service name").fill("Commissioning service");
  await page.getByLabel("SKU / catalog code").fill("SERVICE-01");
  await page.getByLabel("Unit of measure", { exact: false }).fill("Job");
  await page
    .getByLabel("Description & specification")
    .fill("Testing and commissioning of alarm system");
  await page.getByLabel("Service / installation rate per unit").fill("200");
  await page
    .getByLabel("Reason for addition")
    .fill("Commissioning per client PO");
  await page
    .getByRole("button", { name: "Save BOQ item", exact: true })
    .click();
  await expect(
    page.getByRole("cell", { name: "Service", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Approve order" }).click();
  await expect(page.getByText("Approved", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Edit Fire alarm panel", exact: true })
    .click();
  await expect(page.getByLabel("BOQ / client line reference")).toHaveValue(
    "A.01",
  );
  await page.getByLabel("Ordered quantity").fill("12");
  await page.getByLabel("Reason for update").fill("Client variation CV-01");
  await page
    .getByRole("button", { name: "Update BOQ item", exact: true })
    .click();
  await expect(
    page.getByText("Awaiting approval", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "12", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: ".local/boq-tests/register-desktop.png",
    fullPage: true,
  });
  await page.reload();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Projects", exact: true })
    .click();
  await page.getByText("BOQ test project", { exact: true }).click();
  await page.getByRole("button", { name: "BOQ", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: "12", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("button", { name: "Edit Commissioning service", exact: true })
    .click();
  await expect(
    page.getByLabel("Service / installation rate per unit"),
  ).toHaveValue("200");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: ".local/boq-tests/form-mobile.png",
    fullPage: true,
  });
  const saved = await (
    await page.request.get(`/api/v1/projects/${project.id}`, { headers })
  ).json();
  expect(saved.workOrders[0].items).toHaveLength(2);
});
