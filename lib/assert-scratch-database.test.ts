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

  it("allows a database name containing \"scale_scratch\" or \"scale-scratch\"", () => {
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/antenne_tilburg_scale_scratch"),
    ).not.toThrow();
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/antenne-tilburg-scale-scratch"),
    ).not.toThrow();
  });

  it("rejects a bare \"scale\" substring with no \"_scratch\"/\"-scratch\" suffix — too common in real names (Scaleway, autoscale) to allow broadly", () => {
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/acme_scaleway_prod"),
    ).toThrow(/Refusing to run against database/);
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/antenne_tilburg_autoscale"),
    ).toThrow(/Refusing to run against database/);
  });

  it("rejects \"scale_scratch\"/\"scale-scratch\" appearing unanchored inside a longer, unrelated word — /code-review finding on the first narrowing fix", () => {
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/mega-scale-scratchpad"),
    ).toThrow(/Refusing to run against database/);
    expect(() =>
      assertScratchDatabase("postgresql://user@localhost:5432/upscale_scratch_env"),
    ).toThrow(/Refusing to run against database/);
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
