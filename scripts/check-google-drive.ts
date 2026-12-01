import { config } from "dotenv";
import { resolve } from "node:path";
import { GoogleDriveStorage } from "../apps/api/src/google-drive";

config({ path: resolve(__dirname, "../.env") });
new GoogleDriveStorage()
  .checkRoot()
  .then((folder) => {
    console.log(
      `Google Drive ready: ${folder.name} (writable ${folder.driveId ? "Shared Drive" : "My Drive"} folder).`,
    );
  })
  .catch((error: unknown) => {
    console.error(
      error instanceof Error
        ? error.message
        : "Google Drive connection check failed",
    );
    process.exitCode = 1;
  });
