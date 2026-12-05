// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

import {
  resolveArtists,
  resolveVariousArtists,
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

// Looked up by normalizedName, not an exact `name` match — see
// docs/features/uppercase-names.md: a code deploy (this constant) and the
// existing-data uppercase script can land out of lockstep, so the stored
// row's casing may briefly disagree with VARIOUS_ARTISTS_NAME's. A
// normalizedName lookup finds the same row regardless of which casing is
// currently stored, making deploy order irrelevant.
describe("resolveVariousArtists", () => {
  function fakeDelegate(options: {
    existing?: { id: string; name: string } | null;
    createResult?: { id: string; name: string };
    createError?: unknown;
  }): VariousArtistsDelegate & { findFirst: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> } {
    const findFirst = vi.fn(async () => options.existing ?? null);
    const create = vi.fn(async () => {
      if (options.createError) throw options.createError;
      return options.createResult ?? { id: "va1", name: VARIOUS_ARTISTS_NAME };
    });
    return { findFirst, create };
  }

  it("finds the shared entity by normalizedName and does not create", async () => {
    const delegate = fakeDelegate({ existing: { id: "existing-id", name: VARIOUS_ARTISTS_NAME } });
    const result = await resolveVariousArtists(delegate);
    expect(delegate.findFirst).toHaveBeenCalledWith({
      where: { normalizedName: "various artists" },
    });
    expect(delegate.create).not.toHaveBeenCalled();
    expect(result).toEqual({ id: "existing-id", name: VARIOUS_ARTISTS_NAME });
  });

  it("finds the shared entity even when its stored name's casing differs from the constant", async () => {
    // Simulates the code deploying before the existing-data script runs.
    const delegate = fakeDelegate({ existing: { id: "existing-id", name: "Various Artists" } });
    const result = await resolveVariousArtists(delegate);
    expect(result).toEqual({ id: "existing-id", name: "Various Artists" });
  });

  it("creates the entity under the literal uppercase name when none exists", async () => {
    const delegate = fakeDelegate({ existing: null });
    const result = await resolveVariousArtists(delegate);
    expect(delegate.create).toHaveBeenCalledWith({
      data: { name: VARIOUS_ARTISTS_NAME, normalizedName: "various artists" },
    });
    expect(result).toEqual({ id: "va1", name: VARIOUS_ARTISTS_NAME });
  });

  it("re-fetches and returns the row on a concurrent-create race (P2002) instead of throwing", async () => {
    const delegate = fakeDelegate({ existing: null, createError: { code: "P2002" } });
    // The second findFirst call (after the failed create) finds what the
    // other concurrent request just committed.
    delegate.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "winner-id", name: VARIOUS_ARTISTS_NAME });

    const result = await resolveVariousArtists(delegate);

    expect(result).toEqual({ id: "winner-id", name: VARIOUS_ARTISTS_NAME });
  });

  it("re-throws a create error that isn't a unique-constraint race", async () => {
    const delegate = fakeDelegate({ existing: null, createError: new Error("db down") });
    await expect(resolveVariousArtists(delegate)).rejects.toThrow("db down");
  });
});
