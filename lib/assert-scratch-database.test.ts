import { describe, it, expect } from "vitest";

import { assertScratchDatabase } from "@/lib/assert-scratch-database";

describe("assertScratchDatabase", () => {
  it("allows a database name containing \"test\"", () => {
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/antenne_tilburg_test"),
    ).not.toThrow();
  });

  it("allows a database name containing \"e2e\"", () => {
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/antenne_tilburg_e2e_scratch"),
    ).not.toThrow();
  });

  it("allows a database name containing \"scale\" (and neither \"e2e\" nor \"test\")", () => {
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/antenne_tilburg_scale_scratch"),
    ).not.toThrow();
  });

  it("is case-insensitive", () => {
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/Antenne_E2E_Scratch"),
    ).not.toThrow();
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/Antenne_TEST"),
    ).not.toThrow();
  });

  it("rejects a database name with neither \"e2e\" nor \"test\"", () => {
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/antenne_tilburg"),
    ).toThrow(/Refusing to run against database "antenne_tilburg"/);
  });

  it("rejects a missing DATABASE_URL", () => {
    expect(() => assertScratchDatabase(undefined)).toThrow(/DATABASE_URL must be set/);
  });

  it("rejects an invalid URL", () => {
    expect(() => assertScratchDatabase("not a url")).toThrow(/not a valid URL/);
  });
});
