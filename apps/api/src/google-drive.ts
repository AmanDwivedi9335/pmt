import { createHash, createPrivateKey, sign } from "node:crypto";

const api = "https://www.googleapis.com/drive/v3";
const tokenUrl = "https://oauth2.googleapis.com/token";
const folderMime = "application/vnd.google-apps.folder";
export const driveCategories = [
  "DOCUMENTS",
  "WORK_ORDERS",
  "SITE_MEDIA",
  "ATTENDANCE_PHOTOS",
] as const;
export type DriveCategory = (typeof driveCategories)[number];
const labels: Record<DriveCategory, string> = {
  DOCUMENTS: "Documents",
  WORK_ORDERS: "Work Orders",
  SITE_MEDIA: "Site Media",
  ATTENDANCE_PHOTOS: "Attendance Photos",
};
export function useGoogleDrive() {
  return process.env.DOCUMENT_STORAGE_PROVIDER === "google-drive";
}
export function driveKey(key: string) {
  const match =
    /^gdrive:([\w-]+):(DOCUMENTS|WORK_ORDERS|SITE_MEDIA|ATTENDANCE_PHOTOS)$/.exec(
      key,
    );
  if (!match) throw new Error("Invalid Google Drive file reference");
  return { id: match[1], category: match[2] as DriveCategory };
}
export function isDriveKey(key: string) {
  return key.startsWith("gdrive:");
}

export function driveConfiguration(env: NodeJS.ProcessEnv = process.env) {
  const authMode = env.GOOGLE_DRIVE_AUTH_MODE || "service-account";
  const root = env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
  if (!root || !/^[\w-]+$/.test(root))
    throw new Error(
      "Set GOOGLE_DRIVE_ROOT_FOLDER_ID to the destination folder ID",
    );
  if (authMode === "oauth") {
    const clientId = env.GOOGLE_DRIVE_OAUTH_CLIENT_ID;
    const clientSecret = env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET;
    const refreshToken = env.GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN;
    if (!clientId || !clientSecret || !refreshToken)
      throw new Error(
        "Set GOOGLE_DRIVE_OAUTH_CLIENT_ID, GOOGLE_DRIVE_OAUTH_CLIENT_SECRET and GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN on the API and worker",
      );
    return {
      authMode: "oauth" as const,
      root,
      clientId,
      clientSecret,
      refreshToken,
    };
  }
  if (authMode !== "service-account")
    throw new Error("GOOGLE_DRIVE_AUTH_MODE must be oauth or service-account");
  const email = env.GOOGLE_DRIVE_CLIENT_EMAIL;
  const privateKey = env.GOOGLE_DRIVE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (
    !email ||
    !/^[^\s@]+@[^\s@]+\.gserviceaccount\.com$/.test(email) ||
    !privateKey ||
    !root ||
    !/^[\w-]+$/.test(root)
  )
    throw new Error(
      "Set GOOGLE_DRIVE_CLIENT_EMAIL, GOOGLE_DRIVE_PRIVATE_KEY and GOOGLE_DRIVE_ROOT_FOLDER_ID on the API and worker",
    );
  try {
    createPrivateKey(privateKey);
  } catch {
    throw new Error(
      "GOOGLE_DRIVE_PRIVATE_KEY must contain the service account PEM private key",
    );
  }
  return { authMode: "service-account" as const, email, privateKey, root };
}

type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  md5Checksum?: string;
  parents?: string[];
  driveId?: string;
  capabilities?: { canAddChildren?: boolean };
  appProperties?: Record<string, string>;
};
class DriveError extends Error {
  constructor(readonly status: number) {
    super(
      `Google Drive request failed (${status}). Check Drive credentials, the Drive API and destination folder permissions.`,
    );
  }
}

export class GoogleDriveStorage {
  private token?: { value: string; expires: number };
  private tokenRequest?: Promise<string>;
  private folders = new Map<string, Promise<string>>();
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  private async accessToken() {
    if (this.token && this.token.expires > Date.now() + 60000)
      return this.token.value;
    if (this.tokenRequest) return this.tokenRequest;
    this.tokenRequest = (async () => {
      const settings = driveConfiguration(this.env);
      let body: URLSearchParams;
      if (settings.authMode === "oauth") {
        body = new URLSearchParams({
          grant_type: "refresh_token",
          client_id: settings.clientId,
          client_secret: settings.clientSecret,
          refresh_token: settings.refreshToken,
        });
      } else {
        const { email, privateKey } = settings;
        const now = Math.floor(Date.now() / 1000);
        const encode = (value: unknown) =>
          Buffer.from(JSON.stringify(value)).toString("base64url");
        const claims = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: email, scope: "https://www.googleapis.com/auth/drive", aud: tokenUrl, iat: now, exp: now + 3600 })}`;
        const jwt = `${claims}.${sign("RSA-SHA256", Buffer.from(claims), privateKey).toString("base64url")}`;
        body = new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: jwt,
        });
      }
      const response = await fetch(tokenUrl, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok)
        throw new Error(
          settings.authMode === "oauth"
            ? "Google Drive authentication failed. Check the OAuth client credentials and refresh token; reauthorize if access was revoked or expired."
            : "Google Drive authentication failed. Check service account email, private key and server clock.",
        );
      const value = (await response.json()) as {
        access_token: string;
        expires_in: number;
      };
      if (!value.access_token || !Number.isFinite(value.expires_in))
        throw new Error("Invalid Google Drive authentication response");
      this.token = {
        value: value.access_token,
        expires: Date.now() + value.expires_in * 1000,
      };
      return value.access_token;
    })();
    try {
      return await this.tokenRequest;
    } finally {
      this.tokenRequest = undefined;
    }
  }

  private async request(url: string, init: RequestInit = {}) {
    const response = await fetch(url, {
      ...init,
      headers: {
        ...init.headers,
        Authorization: `Bearer ${await this.accessToken()}`,
      },
      signal: AbortSignal.timeout(60000),
      redirect: "error",
    });
    if (!response.ok) {
      if (response.status === 401) this.token = undefined;
      throw new DriveError(response.status);
    }
    return response;
  }
  async metadata(id: string): Promise<DriveFile> {
    return (
      await this.request(
        `${api}/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=id,name,mimeType,size,md5Checksum,parents,driveId,capabilities,appProperties`,
      )
    ).json();
  }
  async checkRoot() {
    const root = await this.metadata(driveConfiguration(this.env).root);
    if (
      root.mimeType !== folderMime ||
      (driveConfiguration(this.env).authMode === "service-account" &&
        !root.driveId) ||
      !root.capabilities?.canAddChildren
    )
      throw new Error(
        driveConfiguration(this.env).authMode === "oauth"
          ? "GOOGLE_DRIVE_ROOT_FOLDER_ID must be a writable Google Drive folder for the authorized Gmail account"
          : "GOOGLE_DRIVE_ROOT_FOLDER_ID must be a writable folder in a Google Workspace Shared Drive",
      );
    return root;
  }
  async allocate(category: DriveCategory) {
    await this.checkRoot();
    const result = (await (
      await this.request(
        `${api}/files/generateIds?count=1&space=drive&type=files`,
      )
    ).json()) as { ids: string[] };
    if (!result.ids?.[0])
      throw new Error("Google Drive did not allocate a file ID");
    return `gdrive:${result.ids[0]}:${category}`;
  }
  private folder(parent: string, name: string) {
    const cacheKey = `${parent}/${name}`;
    if (!this.folders.has(cacheKey))
      this.folders.set(
        cacheKey,
        (async () => {
          const quote = (v: string) =>
            v.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
          const q = `'${quote(parent)}' in parents and name = '${quote(name)}' and mimeType = '${folderMime}' and trashed = false`;
          const result = (await (
            await this.request(
              `${api}/files?${new URLSearchParams({ q, supportsAllDrives: "true", includeItemsFromAllDrives: "true", fields: "files(id)", pageSize: "100" })}`,
            )
          ).json()) as { files: { id: string }[] };
          if (result.files[0]) return result.files[0].id;
          const created = (await (
            await this.request(
              `${api}/files?supportsAllDrives=true&fields=id`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  name,
                  mimeType: folderMime,
                  parents: [parent],
                }),
              },
            )
          ).json()) as { id: string };
          return created.id;
        })().catch((error) => {
          this.folders.delete(cacheKey);
          throw error;
        }),
      );
    return this.folders.get(cacheKey)!;
  }

  async upload(
    key: string,
    bytes: Buffer,
    file: {
      name: string;
      mimeType: string;
      orgId: string;
      projectId: string;
      projectName: string;
      projectCode: string;
    },
    clean = false,
    cleanParent?: string,
  ) {
    const { id, category } = driveKey(key);
    const checksum = createHash("md5").update(bytes).digest("hex");
    // Preallocated IDs make retries safe after a lost upload response.
    try {
      const existing = await this.metadata(id);
      if (
        existing.md5Checksum === checksum &&
        existing.appProperties?.orgId === file.orgId &&
        existing.appProperties?.projectId === file.projectId
      )
        return;
      throw new Error(
        "Google Drive upload ID already contains different bytes",
      );
    } catch (error) {
      if (!(error instanceof DriveError && error.status === 404)) throw error;
    }
    let parent = cleanParent;
    if (!parent) {
      await this.checkRoot();
      const org = await this.folder(
        driveConfiguration(this.env).root,
        `Organization ${file.orgId}`,
      );
      const project = await this.folder(
        org,
        `${file.projectCode} - ${file.projectName} [${file.projectId}]`
          .replace(/[\x00-\x1f/\\]/g, " ")
          .slice(0, 240),
      );
      parent = await this.folder(project, labels[category]);
    }
    const destination = clean
      ? parent
      : await this.folder(parent, "_Quarantine");
    const response = await this.request(
      `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Upload-Content-Type": file.mimeType,
          "X-Upload-Content-Length": String(bytes.length),
        },
        body: JSON.stringify({
          id,
          name: file.name,
          mimeType: file.mimeType,
          parents: [destination],
          appProperties: {
            orgId: file.orgId,
            projectId: file.projectId,
            cleanParent: parent,
            scanState: clean ? "CLEAN" : "QUARANTINED",
          },
        }),
      },
    );
    const location = response.headers.get("location");
    if (
      !location ||
      new URL(location).origin !== "https://www.googleapis.com" ||
      !new URL(location).pathname.startsWith("/upload/drive/")
    )
      throw new Error("Invalid Google Drive resumable upload URL");
    await this.request(location, {
      method: "PUT",
      headers: {
        "Content-Type": file.mimeType,
        "Content-Length": String(bytes.length),
      },
      body: new Uint8Array(bytes).buffer,
    });
  }
  async read(key: string, maxBytes: number) {
    const response = await this.request(
      `${api}/files/${driveKey(key).id}?alt=media&supportsAllDrives=true`,
    );
    const chunks: Buffer[] = [];
    let size = 0;
    if (!response.body) throw new Error("Google Drive returned an empty file");
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) {
          await reader.cancel();
          throw new Error("Google Drive file exceeds the authorized size");
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks);
  }
  async promote(
    key: string,
    bytes: Buffer,
    file: { name: string; mimeType: string; orgId: string; projectId: string },
  ) {
    const original = await this.metadata(driveKey(key).id);
    const parent = original.appProperties?.cleanParent;
    if (!parent)
      throw new Error("Google Drive file has no project folder reference");
    const cleanKey =
      original.appProperties?.cleanKey ||
      (await this.allocate(driveKey(key).category));
    if (!original.appProperties?.cleanKey) {
      await this.request(
        `${api}/files/${driveKey(key).id}?supportsAllDrives=true`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appProperties: { cleanKey } }),
        },
      );
    }
    await this.upload(
      cleanKey,
      bytes,
      { ...file, projectName: "", projectCode: "" },
      true,
      parent,
    );
    return cleanKey;
  }
}
export const googleDrive = new GoogleDriveStorage();
