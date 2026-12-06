// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

import {
  resolveArtists,
  resolveVariousArtists,
  VariousArtistsAmbiguousError,
  VARIOUS_ARTISTS_NAME,
  type ArtistDelegate,
  type VariousArtistsDelegate,
} from "@/lib/resolve-artists";

function fakeDelegate(rows: { id: string; name: string }[]): ArtistDelegate {
  return {
    findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
      rows.filter((r) => where.id.in.includes(r.id)),
    ),
  };
}

describe("resolveArtists", () => {
  it("resolves all ids, preserving the requested order (not DB order)", async () => {
    const delegate = fakeDelegate([
      { id: "a2", name: "Surgeon" },
      { id: "a1", name: "Jeff Mills" },
    ]);

    const result = await resolveArtists(delegate, ["a1", "a2"]);

    expect(result).toEqual([
      { id: "a1", name: "Jeff Mills" },
      { id: "a2", name: "Surgeon" },
    ]);
  });

  it("returns null when the primary (first) artist no longer exists", async () => {
    const delegate = fakeDelegate([{ id: "a2", name: "Surgeon" }]);
    expect(await resolveArtists(delegate, ["a1", "a2"])).toBeNull();
  });

  it("returns null when a non-primary artist no longer exists", async () => {
    // The exact gap the review found: only artistIds[0] used to be checked.
    const delegate = fakeDelegate([{ id: "a1", name: "Jeff Mills" }]);
    expect(await resolveArtists(delegate, ["a1", "a2"])).toBeNull();
  });

  it("queries once for the full id set, not once per id", async () => {
    const delegate = fakeDelegate([
      { id: "a1", name: "Jeff Mills" },
      { id: "a2", name: "Surgeon" },
    ]);
    await resolveArtists(delegate, ["a1", "a2"]);
    expect(delegate.findMany).toHaveBeenCalledTimes(1);
    expect(delegate.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["a1", "a2"] } },
    });
  });
});

// Looked up two ways and reconciled — see docs/features/uppercase-names.md:
// by normalizedName (so a code deploy of VARIOUS_ARTISTS_NAME and the
// existing-data uppercase script landing out of lockstep still finds the
// row regardless of which casing is currently stored) AND by exact name
// (so a row whose normalizedName hasn't been backfilled yet — schema
// default "" — is still found). More than one distinct candidate is a
// genuine ambiguity (e.g. the legacy-imported row and the live entity both
// present, mid-migration) and must never be silently resolved by picking
// one — normalizedName has no unique constraint or tiebreak, so a bare
// findFirst could nondeterministically return either row.
describe("resolveVariousArtists", () => {
  function fakeDelegate(options: {
    byNormalized?: { id: string; name: string }[];
    byExact?: { id: string; name: string } | null;
    createResult?: { id: string; name: string };
    createError?: unknown;
  }): VariousArtistsDelegate & {
    findMany: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
  } {
    const findMany = vi.fn(async () => options.byNormalized ?? []);
    const findFirst = vi.fn(async () => options.byExact ?? null);
    const create = vi.fn(async () => {
      if (options.createError) throw options.createError;
      return options.createResult ?? { id: "va1", name: VARIOUS_ARTISTS_NAME };
    });
    return { findMany, findFirst, create };
  }

  it("finds the shared entity by normalizedName and does not create", async () => {
    const delegate = fakeDelegate({
      byNormalized: [{ id: "existing-id", name: VARIOUS_ARTISTS_NAME }],
      byExact: { id: "existing-id", name: VARIOUS_ARTISTS_NAME },
    });
    const result = await resolveVariousArtists(delegate);
    expect(delegate.findMany).toHaveBeenCalledWith({
      where: { normalizedName: "various artists" },
    });
    expect(delegate.create).not.toHaveBeenCalled();
    expect(result).toEqual({ id: "existing-id", name: VARIOUS_ARTISTS_NAME });
  });

  it("finds the shared entity even when its stored name's casing differs from the constant", async () => {
    // Simulates the code deploying before the existing-data script runs.
    const row = { id: "existing-id", name: "Various Artists" };
    const delegate = fakeDelegate({ byNormalized: [row], byExact: null });
    const result = await resolveVariousArtists(delegate);
    expect(result).toEqual(row);
  });

  it("finds the entity by exact name when its normalizedName hasn't been backfilled yet", async () => {
    // normalizedName still "" (schema default) -- invisible to the
    // normalizedName lookup, but the literal name match still finds it.
    const row = { id: "existing-id", name: VARIOUS_ARTISTS_NAME };
    const delegate = fakeDelegate({ byNormalized: [], byExact: row });
    const result = await resolveVariousArtists(delegate);
    expect(result).toEqual(row);
    expect(delegate.create).not.toHaveBeenCalled();
  });

  it("throws, naming both rows, when two distinct candidates exist (ambiguous — never guesses)", async () => {
    const live = { id: "live-id", name: "Various Artists" };
    const legacy = { id: "legacy-id", name: "VARIOUS ARTISTS" };
    const delegate = fakeDelegate({ byNormalized: [live, legacy], byExact: legacy });

    await expect(resolveVariousArtists(delegate)).rejects.toThrow(/live-id/);
    await expect(resolveVariousArtists(delegate)).rejects.toThrow(/legacy-id/);
    expect(delegate.create).not.toHaveBeenCalled();
  });

  it("throws a named, catchable error type for the ambiguous case, not a bare Error", async () => {
    const delegate = fakeDelegate({
      byNormalized: [
        { id: "a", name: "Various Artists" },
        { id: "b", name: "VARIOUS ARTISTS" },
      ],
    });
    await expect(resolveVariousArtists(delegate)).rejects.toBeInstanceOf(
      VariousArtistsAmbiguousError,
    );
  });

  it("creates the entity under the literal uppercase name when none exists", async () => {
    const delegate = fakeDelegate({ byNormalized: [], byExact: null });
    const result = await resolveVariousArtists(delegate);
    expect(delegate.create).toHaveBeenCalledWith({
      data: { name: VARIOUS_ARTISTS_NAME, normalizedName: "various artists" },
    });
    expect(result).toEqual({ id: "va1", name: VARIOUS_ARTISTS_NAME });
  });

  it("re-fetches by exact name and returns the row on a concurrent-create race (P2002) instead of throwing", async () => {
    const delegate = fakeDelegate({
      byNormalized: [],
      byExact: null,
      createError: { code: "P2002" },
    });
    // The second findFirst call (after the failed create) finds what the
    // other concurrent request just committed -- by exact name, which is
    // always correct here (that's exactly what just failed to insert),
    // robust even if the winner's normalizedName isn't backfilled yet.
    delegate.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "winner-id", name: VARIOUS_ARTISTS_NAME });

    const result = await resolveVariousArtists(delegate);

    expect(result).toEqual({ id: "winner-id", name: VARIOUS_ARTISTS_NAME });
    expect(delegate.findFirst).toHaveBeenLastCalledWith({ where: { name: VARIOUS_ARTISTS_NAME } });
  });

  it("re-throws the original P2002 error if the post-race re-fetch still finds nothing", async () => {
    const error = { code: "P2002" };
    const delegate = fakeDelegate({ byNormalized: [], byExact: null, createError: error });
    // Both the initial lookup and the post-race re-fetch return null.
    delegate.findFirst.mockResolvedValue(null);

    await expect(resolveVariousArtists(delegate)).rejects.toBe(error);
  });

  it("re-throws a create error that isn't a unique-constraint race", async () => {
    const delegate = fakeDelegate({
      byNormalized: [],
      byExact: null,
      createError: new Error("db down"),
    });
    await expect(resolveVariousArtists(delegate)).rejects.toThrow("db down");
  });
});
