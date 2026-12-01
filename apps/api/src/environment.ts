import { z } from "@pmt/shared";
import ConnectionString from "mongodb-connection-string-url";
import { driveConfiguration } from "./google-drive";

export function validateEnvironment(env: NodeJS.ProcessEnv) {
  const port = z.coerce.number().int().min(1).max(65535);
  const schema = z.object({
    DATABASE_URL: z.string().refine((value) => {
      try {
        new ConnectionString(value);
        return true;
      } catch {
        return false;
      }
    }, "MongoDB connection URL required"),
    APP_ORIGIN: z.string().url(),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: port.optional(),
    API_PORT: port.default(4000),
    IDENTITY_MAIL_KEY: z.string().regex(/^[a-f0-9]{64}$/i),
    INVITATION_HOURS: z.coerce.number().int().min(1).max(168).default(48),
    SESSION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    DOCUMENT_STORAGE_PROVIDER: z.enum(["s3", "google-drive"]).default("s3"),
  });
  const result = schema.safeParse(env);
  if (!result.success) {
    const fields = result.error.flatten().fieldErrors;
    const databaseHelp = fields.DATABASE_URL
      ? ". Set DATABASE_URL to a MongoDB connection string (mongodb:// or mongodb+srv://)"
      : "";
    throw new Error(
      `Invalid environment configuration: ${Object.keys(fields).join(", ")}${databaseHelp}`,
    );
  }
  if (
    result.data.NODE_ENV === "production" &&
    new URL(result.data.APP_ORIGIN).protocol !== "https:"
  )
    throw new Error("Production APP_ORIGIN must use HTTPS");
  if (result.data.DOCUMENT_STORAGE_PROVIDER === "google-drive")
    driveConfiguration(env);
  return result.data;
}
