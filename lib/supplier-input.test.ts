import { describe, it, expect } from "vitest";

import { parseSupplierInput } from "@/lib/supplier-input";

describe("parseSupplierInput", () => {
  it("accepts a name with optional contact, trimmed", () => {
    const result = parseSupplierInput({ name: "  Kalahari Oyster Cult  ", contact: " ask for Jules " });
    expect(result).toEqual({ ok: true, data: { name: "Kalahari Oyster Cult", contact: "ask for Jules" } });
  });

  it("nullifies an explicitly blank contact", () => {
    const result = parseSupplierInput({ name: "X", contact: "" });
    expect(result.ok && result.data.contact).toBeNull();
  });

  // An absent key must NOT become null — null would be written to the DB on
  // update and clear an existing value. Omitting the key entirely lets the
  // caller pass `data` straight to Prisma's update, which leaves an omitted
  // column untouched. See lib/supplier-input.ts's SupplierInput comment and
  // app/api/admin/suppliers/suppliers.test.ts's route-level proof.
  it("omits contact entirely when the key is absent, instead of nulling it", () => {
    const result = parseSupplierInput({ name: "X" });
    expect(result.ok && "contact" in result.data).toBe(false);
  });

  it("rejects a blank name", () => {
    expect(parseSupplierInput({ name: "   " }).ok).toBe(false);
    expect(parseSupplierInput({}).ok).toBe(false);
  });
});
