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

  // "scale" alone would be too broad — it's a common substring in real
  // names (Scaleway, autoscale, a product/client literally named with
  // "scale" in it), unlike the narrower jargon "e2e"/"test". Require the
  // more specific "scale_scratch"/"scale-scratch" instead (/code-review
  // finding on feature/force-capitals's successor branch).
  const lower = databaseName.toLowerCase();
  const isScratch =
    lower.includes("e2e") || lower.includes("test") || /scale[_-]scratch/.test(lower);
  if (!isScratch) {
    throw new Error(
      `Refusing to run against database "${databaseName}" — its name must ` +
        'contain "e2e", "test", or "scale_scratch"/"scale-scratch" ' +
        "(case-insensitive). This script creates real rows and is not safe " +
        "to run against a real database. Point DATABASE_URL at a scratch " +
        "database instead.",
    );
  }
}
