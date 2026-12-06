import { describe, it, expect } from "vitest";

import { parseDatabaseUrl } from "@/lib/database-url";

describe("parseDatabaseUrl", () => {
  it("extracts the database name and host", () => {
    expect(parseDatabaseUrl("postgresql://user@localhost:5432/antenne_tilburg")).toEqual({
      name: "antenne_tilburg",
      host: "localhost:5432",
    });
  });

  it("throws on an invalid URL", () => {
    expect(() => parseDatabaseUrl("not a url")).toThrow();
  });
});
