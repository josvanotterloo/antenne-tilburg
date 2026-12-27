export interface SupplierInput {
  name: string;
  // Absent (key omitted entirely) means "don't touch contact" — the caller
  // (PATCH /api/admin/suppliers/[id]) passes this object straight to
  // Prisma's update `data`, where an omitted key leaves the column
  // unchanged. Explicitly sent as "" means "clear it" (normalized to null).
  // The admin UI no longer has a Contact field and never sends this key at
  // all — see docs/features/order-transaction-redesign.md — but the API
  // still accepts it for any other caller.
  contact?: string | null;
}

export type ParseResult = { ok: true; data: SupplierInput } | { ok: false; error: string };

export function parseSupplierInput(body: unknown): ParseResult {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name) return { ok: false, error: "Name is required" };
  if (!("contact" in b)) {
    return { ok: true, data: { name } };
  }
  const contact = typeof b.contact === "string" ? b.contact.trim() : "";
  return { ok: true, data: { name, contact: contact || null } };
}
