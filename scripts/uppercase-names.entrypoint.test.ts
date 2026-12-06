// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

// Regression test for a real /code-review finding: importing
// scripts/uppercase-names.ts for its exports (as scripts/uppercase-names.test.ts
// and scripts/verify-scale.ts both do) used to also run main() as an
// unguarded module-level side effect -- confirmed to run a real dry run
// against whatever DATABASE_URL happened to be set (the real dev database,
// in one observed case) on every `npm test`. Mocking PrismaClient here and
// asserting it's never constructed by the bare import proves the entrypoint
// guard actually works, not just that it compiles.
const PrismaClientMock = vi.fn();
vi.mock("@prisma/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@prisma/client")>();
  return { ...actual, PrismaClient: PrismaClientMock };
});

describe("scripts/uppercase-names.ts entrypoint guard", () => {
  it("does not construct a PrismaClient or run main() merely by being imported", async () => {
    await import("./uppercase-names");
    expect(PrismaClientMock).not.toHaveBeenCalled();
  });
});
