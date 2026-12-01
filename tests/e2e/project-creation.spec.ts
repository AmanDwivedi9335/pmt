import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("creates a project with optional budget, exact site coordinates and a retryable client work order", async ({
  page,
}) => {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const register = await page.request.post("/api/v1/auth/register", {
    headers: { Origin: origin },
    data: {
      email: `project-${randomUUID()}@example.test`,
      name: "Project administrator",
      password: "project-creation-test-123",
      organization: "Project creation QA",
    },
  });
  expect(register.status()).toBe(201);
  const me = await (await page.request.get("/api/v1/auth/me")).json();
  const headers = {
    Origin: origin,
    "x-csrf-token": me.csrf,
    "x-organization-id": me.memberships[0].orgId,
  };
  const client = await page.request.post("/api/v1/clients", {
    headers,
    data: { name: "Client with work order" },
  });
  expect(client.status()).toBe(201);
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Projects", exact: true })
    .click();
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const modal = page.getByRole("dialog");
  await modal.getByLabel("Project name").fill("Client site project");
  await modal.getByLabel("Project code").fill("CLIENT-SITE");
  await modal
    .getByLabel(/^Client \*/)
    .selectOption({ label: "Client with work order" });
  await modal.getByLabel("City").fill("Bangalore");
  await expect(modal.getByLabel("Budget (optional)")).toHaveValue("");
  await modal.getByLabel("Latitude", { exact: true }).fill("12.9715987");
  await modal.getByRole("button", { name: "Confirm & save" }).click();
  expect(
    await modal
      .getByLabel("Longitude", { exact: true })
      .evaluate((input: HTMLInputElement) => input.validity.valueMissing),
  ).toBe(true);
  await modal
    .getByLabel("Longitude", { exact: true })
    .pressSequentially("77.5945627");
  await expect(modal.getByLabel("Longitude", { exact: true })).toHaveValue(
    "77.5945627",
  );
  await modal.getByLabel("Client work order (optional)").setInputFiles({
    name: "client-work-order.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await page.screenshot({
    path: ".local/project-creation-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(modal.getByLabel("Latitude", { exact: true })).toBeVisible();
  await page.screenshot({
    path: ".local/project-creation-mobile.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1280, height: 900 });

  let completions = 0;
  let transfers = 0;
  let authorizations = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/documents/upload")
    )
      authorizations++;
  });
  await page.route(
    "**/api/v1/projects/*/documents/*/content",
    async (route) => {
      transfers++;
      if (transfers === 1)
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "File storage is unavailable" },
          }),
        });
      else await route.continue();
    },
  );
  await page.route(
    "**/api/v1/projects/*/documents/*/complete",
    async (route) => {
      completions++;
      if (completions === 1)
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            message: "Temporary upload confirmation failure",
          }),
        });
      else await route.continue();
    },
  );
  await modal.getByRole("button", { name: "Confirm & save" }).click();
  await expect(modal.getByRole("alert")).toContainText(
    "File storage is unavailable",
  );
  await expect(
    modal.getByRole("button", { name: "Finish without work order" }),
  ).toBeVisible();
  await modal.getByRole("button", { name: "Confirm & save" }).click();
  await expect(
    modal.getByText(
      "Project created. Retry the work order upload, or clear the file and save to finish.",
    ),
  ).toBeVisible();
  await modal.getByRole("button", { name: "Confirm & save" }).click();
  await expect(modal).not.toBeVisible();
  const projects = await (
    await page.request.get("/api/v1/projects", { headers })
  ).json();
  expect(projects.total).toBe(1);
  const project = projects.rows[0];
  expect(project.budget).toBe("0");
  expect(project.siteLocation).toEqual({
    latitude: 12.9715987,
    longitude: 77.5945627,
  });
  expect(authorizations).toBe(1);
  expect(transfers).toBe(2);
  expect(completions).toBe(2);
  const documents = await (
    await page.request.get(`/api/v1/projects/${project.id}/documents`, {
      headers,
    })
  ).json();
  expect(documents).toHaveLength(1);
  expect(documents[0]).toMatchObject({
    name: "Client work order - client-work-order.png",
    status: "QUARANTINED",
  });
});
