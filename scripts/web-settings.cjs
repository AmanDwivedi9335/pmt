function resolveWebSettings(settings, inherited, mode) {
  const env = { ...inherited };
  delete env.SEED_EMAIL;
  delete env.SEED_PASSWORD;
  delete env.GOOGLE_DRIVE_CLIENT_EMAIL;
  delete env.GOOGLE_DRIVE_PRIVATE_KEY;
  delete env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
  delete env.GOOGLE_DRIVE_OAUTH_CLIENT_ID;
  delete env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET;
  delete env.GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN;
  for (const key of [
    "APP_ORIGIN",
    "API_INTERNAL_URL",
    "API_PORT",
    "WEB_PORT",
    "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY",
  ]) {
    if (env[key] === undefined && settings[key] !== undefined)
      env[key] = settings[key];
  }
  const origin = new URL(env.APP_ORIGIN || "http://localhost:3000");
  const port =
    env.PORT || env.WEB_PORT || (mode === "dev" && origin.port) || "3000";
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)
    throw new Error("WEB_PORT must be a valid TCP port");
  if (
    mode === "dev" &&
    (origin.port || (origin.protocol === "https:" ? "443" : "80")) !== port
  )
    throw new Error(
      "WEB_PORT must match the port in APP_ORIGIN for local development",
    );
  return { env, port };
}
module.exports = { resolveWebSettings };
