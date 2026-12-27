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

  it("accepts an explicit active flag, true or false", () => {
    expect(parseSupplierInput({ name: "X", active: true })).toEqual({
      ok: true,
      data: { name: "X", active: true },
    });
    expect(parseSupplierInput({ name: "X", active: false })).toEqual({
      ok: true,
      data: { name: "X", active: false },
    });
  });

  // Same reasoning as the contact test above: an absent active key must not
  // become true or false, so a PATCH that doesn't send it leaves the column
  // unchanged (see app/api/admin/suppliers/suppliers.test.ts's route-level
  // proof).
  it("omits active entirely when the key is absent, instead of defaulting it", () => {
    const result = parseSupplierInput({ name: "X" });
    expect(result.ok && "active" in result.data).toBe(false);
  });

  it("rejects a non-boolean active value", () => {
    const result = parseSupplierInput({ name: "X", active: "yes" });
    expect(result).toEqual({ ok: false, error: "active must be a boolean" });
  });
});
