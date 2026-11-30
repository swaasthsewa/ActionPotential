// Runs once when the Next.js server starts (UNVERIFIED: Next.js is not installed here). A Web process without AUTH_DATABASE_URL
// fails here, at start-up, instead of at the first sign-in.
export async function register(): Promise<void> {
  const { assertWebConfig, isNodeRuntime, loadConfig } = await import("./src/platform/config/index.ts");
  if (isNodeRuntime()) assertWebConfig(loadConfig());
}
