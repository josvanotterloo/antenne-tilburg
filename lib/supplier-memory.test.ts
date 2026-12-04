import { describe, it, expect, beforeEach, vi } from "vitest";

import {
  readRememberedSupplier,
  writeRememberedSupplier,
  REMEMBERED_SUPPLIER_STORAGE_KEY,
} from "@/lib/supplier-memory";

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("readRememberedSupplier", () => {
  it("returns null when nothing is stored", () => {
    expect(readRememberedSupplier()).toBeNull();
  });

  it("round-trips a value written by writeRememberedSupplier", () => {
    writeRememberedSupplier({ id: "s1", name: "Beta Distro" });
    expect(readRememberedSupplier()).toEqual({ id: "s1", name: "Beta Distro" });
  });

  it("returns null for corrupt JSON", () => {
    localStorage.setItem(REMEMBERED_SUPPLIER_STORAGE_KEY, "{not json");
    expect(readRememberedSupplier()).toBeNull();
  });

  it.each([
    ["missing id", { name: "Beta Distro" }],
    ["id not a string", { id: 1, name: "Beta Distro" }],
    ["empty id", { id: "", name: "Beta Distro" }],
    ["missing name", { id: "s1" }],
    ["name not a string", { id: "s1", name: 1 }],
    ["an array", ["s1", "Beta Distro"]],
    ["null", null],
    ["a string", "s1"],
  ])("returns null for %s", (_label, value) => {
    localStorage.setItem(REMEMBERED_SUPPLIER_STORAGE_KEY, JSON.stringify(value));
    expect(readRememberedSupplier()).toBeNull();
  });

  it("returns null and does not throw when localStorage.getItem throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readRememberedSupplier()).toBeNull();
  });
});

describe("writeRememberedSupplier", () => {
  it("stores the supplier as JSON", () => {
    writeRememberedSupplier({ id: "s1", name: "Beta Distro" });
    expect(localStorage.getItem(REMEMBERED_SUPPLIER_STORAGE_KEY)).toBe(
      JSON.stringify({ id: "s1", name: "Beta Distro" }),
    );
  });

  it("removes the stored value when called with null", () => {
    writeRememberedSupplier({ id: "s1", name: "Beta Distro" });
    writeRememberedSupplier(null);
    expect(localStorage.getItem(REMEMBERED_SUPPLIER_STORAGE_KEY)).toBeNull();
  });

  it("does not throw when localStorage.setItem throws", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    expect(() => writeRememberedSupplier({ id: "s1", name: "Beta Distro" })).not.toThrow();
  });

  it("does not throw when localStorage.removeItem throws", () => {
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => writeRememberedSupplier(null)).not.toThrow();
  });
});
