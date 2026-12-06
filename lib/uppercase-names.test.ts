import { describe, it, expect } from "vitest";
import fc from "fast-check";

import {
  chunk,
  sampleRandom,
  planArtistUppercase,
  planVariousArtistsCleanup,
  planFieldUppercase,
  planPrimaryArtistNameResync,
  validateConfirmDb,
} from "@/lib/uppercase-names";
import { normalizeReferenceName } from "@/lib/reference-dedupe";
import { VARIOUS_ARTISTS_NAME } from "@/lib/resolve-artists";

describe("chunk", () => {
  it("splits an array into groups of the given size", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("returns one chunk when the array is smaller than the size", () => {
    expect(chunk([1, 2], 5)).toEqual([[1, 2]]);
  });

  it("returns an empty array for empty input", () => {
    expect(chunk([], 5)).toEqual([]);
  });

  it("handles an exact multiple of the chunk size with no trailing remainder", () => {
    expect(chunk([1, 2, 3, 4], 2)).toEqual([[1, 2], [3, 4]]);
  });

  it("never produces a chunk larger than the requested size", () => {
    fc.assert(
      fc.property(fc.array(fc.anything()), fc.integer({ min: 1, max: 50 }), (items, size) => {
        const chunks = chunk(items, size);
        expect(chunks.every((c) => c.length <= size)).toBe(true);
        expect(chunks.flat()).toEqual(items);
      }),
    );
  });
});

describe("sampleRandom", () => {
  it("returns the requested number of elements, all drawn from the input", () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const result = sampleRandom(items, 4);
    expect(result).toHaveLength(4);
    expect(new Set(result).size).toBe(4); // distinct, no repeats
    for (const r of result) expect(items).toContain(r);
  });

  it("returns every element, in some order, when count >= length", () => {
    const items = ["a", "b", "c"];
    const result = sampleRandom(items, 10);
    expect(result).toHaveLength(3);
    expect(new Set(result)).toEqual(new Set(items));
  });

  it("does not mutate the input array", () => {
    const items = [1, 2, 3, 4, 5];
    const copy = [...items];
    sampleRandom(items, 3);
    expect(items).toEqual(copy);
  });

  it("returns an empty array for empty input", () => {
    expect(sampleRandom([], 5)).toEqual([]);
  });

  it("stays unbiased: every element appears with roughly equal frequency over many draws", () => {
    const items = [0, 1, 2, 3, 4];
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < 5000; i++) {
      for (const picked of sampleRandom(items, 2)) counts[picked]++;
    }
    // Each of 5 items picked ~2000 times (2 picks * 5000 draws / 5 items) --
    // a biased `sort(() => Math.random() - 0.5)` shuffle would skew this
    // noticeably; allow generous slack since this is a statistical check.
    for (const count of counts) {
      expect(count).toBeGreaterThan(1500);
      expect(count).toBeLessThan(2500);
    }
  });
});

describe("planArtistUppercase", () => {
  it("plans an update for a row that needs uppercasing", () => {
    const result = planArtistUppercase([
      { id: "a1", name: "Jeff Mills", normalizedName: "jeff mills" },
    ]);
    expect(result.toUpdate).toEqual([
      { id: "a1", name: "JEFF MILLS", normalizedName: "jeff mills" },
    ]);
    expect(result.collisions).toEqual([]);
    expect(result.alreadyCorrect).toBe(0);
  });

  it("counts an already-uppercase row as already correct, not an update", () => {
    const result = planArtistUppercase([
      { id: "a1", name: "JEFF MILLS", normalizedName: "jeff mills" },
    ]);
    expect(result.toUpdate).toEqual([]);
    expect(result.alreadyCorrect).toBe(1);
  });

  it("is idempotent: planning again on the planned result's output finds nothing left to do", () => {
    const first = planArtistUppercase([
      { id: "a1", name: "Jeff Mills", normalizedName: "jeff mills" },
    ]);
    const second = planArtistUppercase(
      first.toUpdate.map((u) => ({ id: u.id, name: u.name, normalizedName: u.normalizedName })),
    );
    expect(second.toUpdate).toEqual([]);
    expect(second.alreadyCorrect).toBe(1);
  });

  it("reports a collision (two rows that uppercase to the same name) and skips both — never picks one", () => {
    const result = planArtistUppercase([
      { id: "a1", name: "Clone", normalizedName: "clone" },
      { id: "a2", name: "CLONE", normalizedName: "clone" },
    ]);
    expect(result.toUpdate).toEqual([]);
    expect(result.collisions).toEqual([
      {
        targetName: "CLONE",
        rows: [
          { id: "a1", name: "Clone", normalizedName: "clone" },
          { id: "a2", name: "CLONE", normalizedName: "clone" },
        ],
      },
    ]);
  });

  it("leaves unrelated rows untouched when only some collide", () => {
    const result = planArtistUppercase([
      { id: "a1", name: "clone", normalizedName: "clone" },
      { id: "a2", name: "CLONE", normalizedName: "clone" },
      { id: "a3", name: "surgeon", normalizedName: "surgeon" },
    ]);
    expect(result.toUpdate).toEqual([
      { id: "a3", name: "SURGEON", normalizedName: "surgeon" },
    ]);
    expect(result.collisions).toHaveLength(1);
  });
});

describe("planVariousArtistsCleanup", () => {
  const normalized = normalizeReferenceName(VARIOUS_ARTISTS_NAME);

  it("does nothing when only one VA-named row exists", () => {
    const rows = [{ id: "live", name: "Various Artists", normalizedName: normalized }];
    const result = planVariousArtistsCleanup(rows, new Map([["live", 12]]));
    expect(result).toEqual({ action: "none" });
  });

  it("plans to delete the unlinked legacy row, keeping the linked live one", () => {
    const rows = [
      { id: "live", name: "Various Artists", normalizedName: normalized },
      { id: "legacy", name: "VARIOUS ARTISTS", normalizedName: normalized },
    ];
    const linkCounts = new Map([
      ["live", 12],
      ["legacy", 0],
    ]);
    const result = planVariousArtistsCleanup(rows, linkCounts);
    expect(result).toEqual({
      action: "delete",
      legacyRow: { id: "legacy", name: "VARIOUS ARTISTS", normalizedName: normalized },
    });
  });

  it("aborts (never deletes) when the presumed-dead row actually has product links", () => {
    const rows = [
      { id: "live", name: "Various Artists", normalizedName: normalized },
      { id: "legacy", name: "VARIOUS ARTISTS", normalizedName: normalized },
    ];
    const linkCounts = new Map([
      ["live", 12],
      ["legacy", 3], // contradicts the "unused for linking" assumption
    ]);
    const result = planVariousArtistsCleanup(rows, linkCounts);
    expect(result.action).toBe("abort");
  });

  it("aborts when more than two VA-named rows exist (ambiguous, needs a human)", () => {
    const rows = [
      { id: "live", name: "Various Artists", normalizedName: normalized },
      { id: "legacy", name: "VARIOUS ARTISTS", normalizedName: normalized },
      { id: "mystery", name: "various  artists", normalizedName: normalized },
    ];
    const linkCounts = new Map([
      ["live", 12],
      ["legacy", 0],
      ["mystery", 0],
    ]);
    const result = planVariousArtistsCleanup(rows, linkCounts);
    expect(result.action).toBe("abort");
  });
});

describe("planFieldUppercase", () => {
  it("plans updates only for rows that actually change", () => {
    const result = planFieldUppercase([
      { id: "p1", value: "zr-001" },
      { id: "p2", value: "ZR-002" },
    ]);
    expect(result).toEqual([{ id: "p1", value: "ZR-001" }]);
  });

  it("is idempotent", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ id: fc.string(), value: fc.string() })),
        (rows) => {
          const once = planFieldUppercase(rows);
          const appliedRows = rows.map((r) => {
            const update = once.find((u) => u.id === r.id);
            return update ? { id: r.id, value: update.value } : r;
          });
          expect(planFieldUppercase(appliedRows)).toEqual([]);
        },
      ),
    );
  });
});

describe("planPrimaryArtistNameResync", () => {
  it("plans an update even when the new name is an empty string (falsy, but a real value)", () => {
    // /code-review found this: `if (newName && ...)` is a truthy check, not
    // a presence check, so a legitimate (if unrealistic in practice) empty
    // new name would be silently skipped rather than applied.
    const result = planPrimaryArtistNameResync(
      [{ id: "p1", primaryArtistName: "Jeff Mills", primaryArtistId: "a1" }],
      new Map([["a1", ""]]),
    );
    expect(result).toEqual([{ id: "p1", primaryArtistName: "" }]);
  });

  it("plans an update when the primary artist's name changed", () => {
    const result = planPrimaryArtistNameResync(
      [{ id: "p1", primaryArtistName: "Jeff Mills", primaryArtistId: "a1" }],
      new Map([["a1", "JEFF MILLS"]]),
    );
    expect(result).toEqual([{ id: "p1", primaryArtistName: "JEFF MILLS" }]);
  });

  it("skips a product whose primary artist name is already correct", () => {
    const result = planPrimaryArtistNameResync(
      [{ id: "p1", primaryArtistName: "JEFF MILLS", primaryArtistId: "a1" }],
      new Map([["a1", "JEFF MILLS"]]),
    );
    expect(result).toEqual([]);
  });

  it("skips a product whose primary artist wasn't renamed", () => {
    const result = planPrimaryArtistNameResync(
      [{ id: "p1", primaryArtistName: "Vril", primaryArtistId: "a2" }],
      new Map([["a1", "JEFF MILLS"]]),
    );
    expect(result).toEqual([]);
  });
});

describe("validateConfirmDb", () => {
  it("rejects --apply with no --confirm-db flag", () => {
    const result = validateConfirmDb("postgresql://user@localhost:5432/antenne_tilburg", null);
    expect(result.ok).toBe(false);
  });

  it("rejects a --confirm-db that doesn't match the connected database", () => {
    const result = validateConfirmDb(
      "postgresql://user@localhost:5432/antenne_tilburg",
      "some_other_db",
    );
    expect(result.ok).toBe(false);
  });

  it("accepts a --confirm-db that exactly matches the connected database", () => {
    const result = validateConfirmDb(
      "postgresql://user@localhost:5432/antenne_tilburg",
      "antenne_tilburg",
    );
    expect(result.ok).toBe(true);
  });

  it("rejects a missing DATABASE_URL", () => {
    expect(validateConfirmDb(undefined, "antenne_tilburg").ok).toBe(false);
  });

  it("rejects an invalid DATABASE_URL", () => {
    expect(validateConfirmDb("not a url", "antenne_tilburg").ok).toBe(false);
  });
});
