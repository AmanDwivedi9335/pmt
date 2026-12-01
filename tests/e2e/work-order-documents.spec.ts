import { expect, test } from "@playwright/test";

test("admin views project work order files and uploads another without creating a work order record", async ({
  page,
}) => {
  const project = {
    id: "project",
    name: "Client site",
    code: "SITE",
    workOrders: [],
    sites: [],
    contacts: [],
    members: [],
    tasks: [],
    documents: [],
    client: { name: "Client" },
    status: "ACTIVE",
  };
  const documents = [
    {
      id: "initial",
      name: "Client work order - initial.pdf",
      category: "WORK_ORDERS",
      status: "CLEAN",
      size: 5,
    },
    {
      id: "other",
      name: "Other document.pdf",
      category: "DOCUMENTS",
      status: "CLEAN",
      size: 5,
    },
  ];
  let upload: any;
  let uploaded = false;
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1/", "");
    let body: unknown = [];
    if (path === "auth/me")
      body = {
        user: { name: "Administrator", email: "admin@example.test" },
        csrf: "test",
        memberships: [
          {
            orgId: "org",
            organization: { name: "Test company", currency: "INR" },
            role: {
              name: "ADMIN",
              permissions: [
                "project.view",
                "document.manage",
                "workorder.manage",
                "organization.manage",
              ],
            },
          },
        ],
      };
    else if (path === "dashboard") body = null;
    else if (path === "projects") body = { rows: [project], total: 1 };
    else if (path === "projects/project") body = project;
    else if (path === "projects/project/documents") body = documents;
    else if (path === "projects/project/documents/upload") {
      upload = request.postDataJSON();
      body = { id: "additional" };
    } else if (path === "projects/project/documents/additional/content") {
      uploaded = request
        .headers()
        ["content-type"].startsWith("multipart/form-data");
      body = { id: "additional" };
    } else if (path === "projects/project/documents/additional/complete") {
      documents.push({
        id: "additional",
        name: upload.name,
        category: upload.category,
        status: "CLEAN",
        size: upload.size,
      });
      body = { status: "CLEAN" };
    }
    await route.fulfill({ json: body });
  });
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Work Orders", exact: true })
    .click();
  await page.locator(".context-selector select").selectOption("project");
  await expect(
    page.getByText("Client work order - initial.pdf", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Other document.pdf", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Work order", exact: true }),
  ).toHaveCount(0);
  await page.locator('input[type="file"]').setInputFiles({
    name: "additional.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-"),
  });
  await expect(page.getByText("additional.pdf", { exact: true })).toBeVisible();
  expect(upload.category).toBe("WORK_ORDERS");
  expect(uploaded).toBe(true);
  await expect(
    page
      .locator("tbody")
      .getByRole("button", { name: "Download", exact: true }),
  ).toHaveCount(2);
});
