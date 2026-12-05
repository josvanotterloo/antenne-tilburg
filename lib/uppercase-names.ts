// Pure planning core for scripts/uppercase-names.ts (the existing-data
// one-time migration for forced capitals — see
// docs/features/uppercase-names.md). Pure over plain row arrays, no DB
// access, so every decision (what to update, what collides, what's safe to
// delete) is independently unit-testable; the runnable wrapper owns all
// Prisma I/O, matching lib/backfill-normalized-names.ts's split.
import { forceCapitals } from "@/lib/force-capitals";
import { normalizeReferenceName } from "@/lib/reference-dedupe";
import { VARIOUS_ARTISTS_NAME } from "@/lib/resolve-artists";

export interface ArtistRow {
  id: string;
  name: string;
  normalizedName: string;
}

export interface ArtistUppercasePlan {
  toUpdate: { id: string; name: string; normalizedName: string }[];
  collisions: { targetName: string; rows: ArtistRow[] }[];
  alreadyCorrect: number;
}

// Groups every row by what it would become under forceCapitals. A group of
// size 1 is either already correct or a safe rename; a group of size >1 is
// a genuine collision (two rows that would end up with the same name) and
// is reported, never auto-resolved — both rows are left untouched. The
// shared "Various Artists" collision is not handled here: it's resolved
// first by planVariousArtistsCleanup below, so by the time this runs there
// is at most one VA-named row left.
export function planArtistUppercase(rows: ArtistRow[]): ArtistUppercasePlan {
  const groups = new Map<string, ArtistRow[]>();
  for (const row of rows) {
    const target = forceCapitals(row.name);
    const bucket = groups.get(target);
    if (bucket) bucket.push(row);
    else groups.set(target, [row]);
  }

  const toUpdate: ArtistUppercasePlan["toUpdate"] = [];
  const collisions: ArtistUppercasePlan["collisions"] = [];
  let alreadyCorrect = 0;

  for (const [target, groupRows] of groups) {
    if (groupRows.length > 1) {
      collisions.push({ targetName: target, rows: groupRows });
      continue;
    }
    const row = groupRows[0];
    if (row.name === target) {
      alreadyCorrect++;
    } else {
      toUpdate.push({ id: row.id, name: target, normalizedName: normalizeReferenceName(target) });
    }
  }

  return { toUpdate, collisions, alreadyCorrect };
}

export type VariousArtistsCleanupPlan =
  | { action: "none" }
  | { action: "delete"; legacyRow: ArtistRow }
  | { action: "abort"; reason: string };

// The legacy-imported "VARIOUS ARTISTS" row (see scripts/migrate-legacy-data.ts
// and docs/features/legacy-migration.md) and the live canonical entity
// (lib/resolve-artists.ts's VARIOUS_ARTISTS_NAME) become textually identical
// once both are uppercase, colliding under Artist.name's unique constraint.
// Resolved as its own dedicated step, run before planArtistUppercase, rather
// than folded into generic collision handling: deletes the unlinked
// duplicate automatically ONLY when real-time product-link counts confirm
// it's genuinely unused, and aborts (never deletes) otherwise — ambiguity
// here is a decision for a human, not something to guess.
export function planVariousArtistsCleanup(
  rows: ArtistRow[],
  linkCountByArtistId: Map<string, number>,
): VariousArtistsCleanupPlan {
  const normalized = normalizeReferenceName(VARIOUS_ARTISTS_NAME);
  const matches = rows.filter((r) => r.normalizedName === normalized);
  if (matches.length <= 1) return { action: "none" };

  const withLinks = matches.filter((r) => (linkCountByArtistId.get(r.id) ?? 0) > 0);
  const withoutLinks = matches.filter((r) => (linkCountByArtistId.get(r.id) ?? 0) === 0);

  if (withLinks.length > 1) {
    return {
      action: "abort",
      reason: `${withLinks.length} Various-Artists-named rows all have product links — cannot determine which is canonical`,
    };
  }
  if (withoutLinks.length !== 1) {
    return {
      action: "abort",
      reason: `expected exactly one unlinked Various-Artists-named duplicate, found ${withoutLinks.length}`,
    };
  }
  return { action: "delete", legacyRow: withoutLinks[0] };
}

export interface FieldRow {
  id: string;
  value: string;
}

// Shared planner for the simple, non-unique fields (Product.catalogNumber,
// Product.contents) — no collision risk, since neither is constrained
// unique; only rows that would actually change are returned, which is what
// makes a second run idempotent (nothing left to plan).
export function planFieldUppercase(rows: FieldRow[]): { id: string; value: string }[] {
  const updates: { id: string; value: string }[] = [];
  for (const row of rows) {
    const target = forceCapitals(row.value);
    if (target !== row.value) updates.push({ id: row.id, value: target });
  }
  return updates;
}

export interface ProductPrimaryArtist {
  id: string;
  primaryArtistName: string;
  primaryArtistId: string;
}

// Product.primaryArtistName is denormalized from its position-0 artist's
// name at save time — for products saved before this migration, it's a
// stale snapshot. Mirrors the resync app/api/admin/artists/[id]/route.ts's
// PATCH already does on every live rename.
export function planPrimaryArtistNameResync(
  products: ProductPrimaryArtist[],
  newNameByArtistId: Map<string, string>,
): { id: string; primaryArtistName: string }[] {
  const updates: { id: string; primaryArtistName: string }[] = [];
  for (const product of products) {
    const newName = newNameByArtistId.get(product.primaryArtistId);
    if (newName && newName !== product.primaryArtistName) {
      updates.push({ id: product.id, primaryArtistName: newName });
    }
  }
  return updates;
}

export type ConfirmDbResult = { ok: true } | { ok: false; error: string };

// --apply's safety check: the caller must name the exact database --apply
// would write to, not just pass a bare flag — printing the resolved host/db
// name (done by the caller) isn't enough on its own since it's easy to skim
// past in a long log. Dry-run never calls this; it's read-only regardless.
export function validateConfirmDb(
  databaseUrl: string | undefined,
  confirmDb: string | null,
): ConfirmDbResult {
  if (!databaseUrl) return { ok: false, error: "DATABASE_URL must be set." };
  let dbName: string;
  try {
    dbName = new URL(databaseUrl).pathname.replace(/^\//, "");
  } catch {
    return { ok: false, error: `DATABASE_URL is not a valid URL: ${databaseUrl}` };
  }
  if (!confirmDb) {
    return {
      ok: false,
      error: `--apply requires --confirm-db=<name>. Connected database is "${dbName}".`,
    };
  }
  if (confirmDb !== dbName) {
    return {
      ok: false,
      error: `--confirm-db="${confirmDb}" does not match the connected database "${dbName}".`,
    };
  }
  return { ok: true };
}
