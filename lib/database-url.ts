// Shared "extract the database name (and host) from a Postgres connection
// URL" logic — previously reimplemented independently in
// lib/assert-scratch-database.ts, lib/uppercase-names.ts's validateConfirmDb,
// scripts/uppercase-names.ts's runUppercaseNames, and
// scripts/verify-scale.ts's resolveDbName, each with its own copy of
// `new URL(databaseUrl).pathname.replace(/^\//, "")` (/code-review finding).
// Throws on an invalid URL — each call site decides how to handle that
// itself (throw further, return a result type, or fall back to a
// placeholder), since they have different contracts; only the parsing
// itself was duplicated.
export function parseDatabaseUrl(databaseUrl: string): { name: string; host: string } {
  const url = new URL(databaseUrl);
  return { name: url.pathname.replace(/^\//, ""), host: url.host };
}
