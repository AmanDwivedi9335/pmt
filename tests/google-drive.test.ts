import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import {
  driveConfiguration,
  driveKey,
  GoogleDriveStorage,
} from "../apps/api/src/google-drive";

const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateKey = pair.privateKey
  .export({ type: "pkcs8", format: "pem" })
  .toString();
const env = {
  GOOGLE_DRIVE_CLIENT_EMAIL: "pmt@test.iam.gserviceaccount.com",
  GOOGLE_DRIVE_PRIVATE_KEY: privateKey.replace(/\n/g, "\\n"),
  GOOGLE_DRIVE_ROOT_FOLDER_ID: "root",
};
const file = {
  name: "Client order.pdf",
  mimeType: "application/pdf",
  orgId: "org-a",
  projectId: "project-a",
  projectName: "Client site",
  projectCode: "SITE",
};
const bytes = Buffer.from("%PDF-test");
afterEach(() => vi.unstubAllGlobals());

function fakeDrive(settings: NodeJS.ProcessEnv = env) {
  let nextId = 0;
  const files = new Map<string, any>([
    [
      "root",
      {
        id: "root",
        driveId: "shared",
        mimeType: "application/vnd.google-apps.folder",
        capabilities: { canAddChildren: true },
      },
    ],
  ]);
  const sessions = new Map<string, any>();
  let jwt = "";
  const fetcher = vi.fn(async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    if (url.hostname === "oauth2.googleapis.com") {
      jwt = (init.body as URLSearchParams).get("assertion")!;
      return Response.json({ access_token: "access-token", expires_in: 3600 });
    }
    expect((init.headers as any).Authorization).toBe("Bearer access-token");
    if (url.pathname.endsWith("/generateIds"))
      return Response.json({ ids: [`file-${++nextId}`] });
    if (url.pathname === "/drive/v3/files" && !init.method) {
      return Response.json({ files: [] });
    }
    if (url.pathname === "/drive/v3/files" && init.method === "POST") {
      const value = {
        ...JSON.parse(String(init.body)),
        id: `folder-${++nextId}`,
      };
      files.set(value.id, value);
      return Response.json(value);
    }
    if (url.pathname === "/upload/drive/v3/files" && init.method === "POST") {
      const metadata = JSON.parse(String(init.body));
      sessions.set(metadata.id, metadata);
      return new Response(null, {
        status: 200,
        headers: {
          location: `https://www.googleapis.com/upload/drive/v3/files?session=${metadata.id}`,
        },
      });
    }
    if (url.searchParams.has("session")) {
      const metadata = sessions.get(url.searchParams.get("session")!);
      const body = Buffer.from(init.body as ArrayBuffer);
      files.set(metadata.id, {
        ...metadata,
        bytes: body,
        size: String(body.length),
        md5Checksum: createHash("md5").update(body).digest("hex"),
      });
      return Response.json({ id: metadata.id });
    }
    const id = url.pathname.split("/").at(-1)!;
    const stored = files.get(id);
    if (!stored) return Response.json({}, { status: 404 });
    if (init.method === "PATCH") {
      Object.assign(
        stored.appProperties,
        JSON.parse(String(init.body)).appProperties,
      );
      return Response.json(stored);
    }
    return url.searchParams.get("alt") === "media"
      ? new Response(new Uint8Array(stored.bytes))
      : Response.json(stored);
  });
  vi.stubGlobal("fetch", fetcher);
  return {
    client: new GoogleDriveStorage(settings),
    files,
    fetcher,
    assertion: () => jwt,
  };
}

describe("Google Drive storage", () => {
  it("uses an OAuth refresh token to upload into a personal Gmail My Drive folder", async () => {
    const settings = {
      GOOGLE_DRIVE_AUTH_MODE: "oauth",
      GOOGLE_DRIVE_ROOT_FOLDER_ID: "root",
      GOOGLE_DRIVE_OAUTH_CLIENT_ID: "client",
      GOOGLE_DRIVE_OAUTH_CLIENT_SECRET: "secret",
      GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN: "refresh",
    };
    const mock = fakeDrive(settings);
    delete mock.files.get("root").driveId;
    const key = await mock.client.allocate("DOCUMENTS");
    await mock.client.upload(key, bytes, file);
    const tokenCall = mock.fetcher.mock.calls.find(([url]) =>
      String(url).includes("oauth2.googleapis.com"),
    )!;
    expect(Object.fromEntries(tokenCall[1]!.body as URLSearchParams)).toEqual({
      grant_type: "refresh_token",
      client_id: "client",
      client_secret: "secret",
      refresh_token: "refresh",
    });
    expect(await mock.client.read(key, bytes.length)).toEqual(bytes);
    expect(() =>
      driveConfiguration({ ...settings, GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN: "" }),
    ).toThrow("GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN");
  });
  it("validates backend credentials without exposing secrets", () => {
    expect(driveConfiguration(env).privateKey).toBe(privateKey);
    expect(() =>
      driveConfiguration({
        ...env,
        GOOGLE_DRIVE_PRIVATE_KEY: "secret-invalid-key",
      }),
    ).toThrow("PEM private key");
    expect(() =>
      driveConfiguration({
        ...env,
        GOOGLE_DRIVE_ROOT_FOLDER_ID: "https://drive.google.com/root",
      }),
    ).toThrow("GOOGLE_DRIVE_ROOT_FOLDER_ID");
    expect(() => driveKey("gdrive:../../outside:DOCUMENTS")).toThrow("Invalid");
  });
  it("signs a service-account JWT and caches access tokens", async () => {
    const mock = fakeDrive();
    await mock.client.allocate("WORK_ORDERS");
    await mock.client.checkRoot();
    const [header, payload, signature] = mock.assertion().split(".");
    expect(
      verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${payload}`),
        pair.publicKey,
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
    expect(
      JSON.parse(Buffer.from(payload, "base64url").toString()),
    ).toMatchObject({
      iss: env.GOOGLE_DRIVE_CLIENT_EMAIL,
      aud: "https://oauth2.googleapis.com/token",
      scope: "https://www.googleapis.com/auth/drive",
    });
    expect(
      mock.fetcher.mock.calls.filter(([url]) =>
        String(url).includes("oauth2.googleapis.com"),
      ),
    ).toHaveLength(1);
  });
  it("rejects My Drive roots and read-only Shared Drive folders", async () => {
    const mock = fakeDrive();
    delete mock.files.get("root").driveId;
    await expect(mock.client.allocate("DOCUMENTS")).rejects.toThrow(
      "Shared Drive",
    );
    mock.files.get("root").driveId = "shared";
    mock.files.get("root").capabilities.canAddChildren = false;
    await expect(mock.client.allocate("DOCUMENTS")).rejects.toThrow("writable");
  });
  it("creates project/category folders, quarantines bytes, and reuses the same upload ID on retries", async () => {
    const mock = fakeDrive();
    const key = await mock.client.allocate("WORK_ORDERS");
    await mock.client.upload(key, bytes, file);
    await mock.client.upload(key, bytes, file);
    const folders = [...mock.files.values()].filter(
      (value) => value.mimeType === "application/vnd.google-apps.folder",
    );
    expect(folders.map((value) => value.name)).toEqual([
      undefined,
      "Organization org-a",
      "SITE - Client site [project-a]",
      "Work Orders",
      "_Quarantine",
    ]);
    expect(
      [...mock.files.values()].filter((value) => value.md5Checksum),
    ).toHaveLength(1);
    await expect(
      mock.client.upload(key, Buffer.from("different"), file),
    ).rejects.toThrow("different bytes");
    expect(await mock.client.read(key, bytes.length)).toEqual(bytes);
    await expect(mock.client.read(key, 1)).rejects.toThrow("authorized size");
  });
  it("publishes verified bytes in the category folder while retaining the quarantine original", async () => {
    const mock = fakeDrive();
    const key = await mock.client.allocate("SITE_MEDIA");
    await mock.client.upload(key, bytes, file);
    const clean = await mock.client.promote(key, bytes, file);
    expect(await mock.client.promote(key, bytes, file)).toBe(clean);
    const original = mock.files.get(driveKey(key).id);
    const verified = mock.files.get(driveKey(clean).id);
    expect(original.appProperties.scanState).toBe("QUARANTINED");
    expect(verified.appProperties.scanState).toBe("CLEAN");
    expect(verified.parents).toEqual([original.appProperties.cleanParent]);
    expect(verified.bytes).toEqual(bytes);
  });
  it("reports authentication failures without returning Google's credential response", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("private credential detail", { status: 401 }),
        ),
    );
    await expect(new GoogleDriveStorage(env).checkRoot()).rejects.toThrow(
      "authentication failed",
    );
    await expect(new GoogleDriveStorage(env).checkRoot()).rejects.not.toThrow(
      "private credential detail",
    );
  });
});
