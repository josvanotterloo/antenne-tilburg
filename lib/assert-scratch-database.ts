// Safety guard for scripts that write real, left-behind rows against
// whatever DATABASE_URL happens to point at (the Playwright e2e smoke
// spec today) — refuses to run unless the database name itself signals
// "disposable", so pointing the wrong env at a real dev/prod database
// fails loudly instead of quietly creating rows there.
export function assertScratchDatabase(databaseUrl: string | undefined): void {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL must be set.");
  }

  let databaseName: string;
  try {
    databaseName = new URL(databaseUrl).pathname.replace(/^\//, "");
  } catch {
    throw new Error(`DATABASE_URL is not a valid URL: ${databaseUrl}`);
  }

  const lower = databaseName.toLowerCase();
  if (!lower.includes("e2e") && !lower.includes("test") && !lower.includes("scale")) {
    throw new Error(
      `Refusing to run against database "${databaseName}" — its name must ` +
        'contain "e2e", "test", or "scale" (case-insensitive). This script ' +
        "creates real rows and is not safe to run against a real database. " +
        "Point DATABASE_URL at a scratch database instead.",
    );
  }
}
