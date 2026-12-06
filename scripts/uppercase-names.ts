// Existing-data migration for forced capitals (DJ DMDN requirement) — see
// docs/features/uppercase-names.md for the full write-up and the exact
// production run steps (take a backup first).
//
// Dry-run by default (read-only). --apply writes, and requires
// --confirm-db=<name> matching the connected database exactly, in addition
// to the host/database name this script always prints — a bare --apply
// flag is not enough to write.
//
// Run:
//   npx tsx scripts/uppercase-names.ts                                   (dry run)
//   npx tsx scripts/uppercase-names.ts --apply --confirm-db=<dbname>     (writes)
//
// Idempotent: a second run (dry or applied) finds nothing left to plan —
// see lib/uppercase-names.ts's planners, each of which only returns rows
// that would actually change.
//
// Collisions (two Artist rows that would uppercase to the same name) are
// always reported read-only, with each row's id, name, and real
// ProductArtist link count — never auto-merged. Resolving one is a manual,
// human decision (rename or delete one row by hand), by design.
//
// Raw SQL writes — the only place in this codebase that uses $executeRaw,
// rather than plain Prisma methods or a Prisma.sql *read*: a dry run
// against the real dev database (38,760 artists, ~40,000 products) crashed
// with Postgres error P2035 ("too many bind variables... received 32768")
// because Prisma's relation-loading strategy issues one bind parameter per
// row for a filtered to-many relation under an unfiltered parent findMany
// — and separately, ~31,000+ individual Prisma .update() calls in one
// $transaction array would exceed Prisma's default 5s transaction timeout
// at real latency. Fixed by: (1) scoping every query to the small set of
// artists actually being renamed instead of scanning the whole Product
// table, and (2) issuing the catalogNumber/contents/primaryArtistName
// writes as chunked (BATCH_SIZE rows/statement), set-based
// `UPDATE ... FROM (VALUES ...)` statements via $executeRaw + Prisma.sql.
// Values are still 100% JS-computed via forceCapitals, bound as Prisma.sql
// template parameters (never string-concatenated) — this never uses
// Postgres's UPPER(), which doesn't reliably reproduce forceCapitals's
// Unicode case mapping (e.g. ß→SS, already relied on elsewhere). The whole
// apply runs inside one prisma.$transaction with an explicit 10-minute
// timeout: every chunk above is a statement *inside* this one transaction,
// never a separate commit, so a crash leaves nothing half-applied. Proven
// safe at real scale (50,000+ products, 40,000+ artists, a 200-row sample
// check, and a second --apply confirming 0 further changes) by
// scripts/verify-scale.ts.
import { pathToFileURL } from "node:url";

import { PrismaClient, Prisma } from "@prisma/client";

import {
  planArtistUppercase,
  planVariousArtistsCleanup,
  planFieldUppercase,
  planPrimaryArtistNameResync,
  validateConfirmDb,
  chunk,
  sampleRandom,
  BATCH_SIZE,
  type ArtistRow,
} from "../lib/uppercase-names";
import { parseDatabaseUrl } from "../lib/database-url";

const SAMPLE_SIZE = 5;
// 10 minutes — generous headroom over scripts/verify-scale.ts's measured
// apply time against a 50,000+ row scratch database (see that script's
// reported timings). Every write is a chunked, set-based statement inside
// this one transaction, so real wall-clock cost is dominated by round-trip
// count (tens, not tens of thousands), not row count.
const TRANSACTION_TIMEOUT_MS = 10 * 60 * 1000;
const TRANSACTION_MAX_WAIT_MS = 10_000;

export interface UppercaseNamesTx {
  artist: {
    delete(args: { where: { id: string } }): Promise<unknown>;
  };
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

export interface UppercaseNamesDelegate {
  artist: {
    findMany(args: {
      where: Record<string, unknown>;
      select: { id: true; name: true; normalizedName: true };
    }): Promise<ArtistRow[]>;
  };
  productArtist: {
    findMany(args: {
      where: { position: 0; artistId: { in: string[] } };
      select: { productId: true; artistId: true };
    }): Promise<{ productId: string; artistId: string }[]>;
    groupBy(args: {
      by: ["artistId"];
      _count: { artistId: true };
    }): Promise<{ artistId: string; _count: { artistId: number } }[]>;
  };
  // Tried tightening this to two exact overloads (matching the two call
  // shapes below) instead of a generic Record<string, unknown> — reverted:
  // it broke structural compatibility with Prisma's own generated
  // PrismaClient type (its ProductFindManyArgs doesn't structurally match
  // a plain `Record<string, never>` where clause), so the real client
  // could no longer satisfy this interface at all. The runtime shape guard
  // in scripts/uppercase-names.test.ts (checked against real captured
  // calls) plus scripts/verify-scale.ts remain the actual protection here,
  // same as the rest of this hand-rolled delegate.
  product: {
    findMany(args: {
      where: Record<string, unknown>;
      select: Record<string, true>;
    }): Promise<Record<string, unknown>[]>;
  };
  $transaction<T>(
    fn: (tx: UppercaseNamesTx) => Promise<T>,
    options?: { timeout?: number; maxWait?: number },
  ): Promise<T>;
}

// Runs `buildSql` once per pre-chunked batch and sums Postgres's own
// reported affected-row count for each -- so a caller gets the real number
// of rows actually written, not a plan computed from a pre-transaction
// snapshot that a concurrent edit could have made stale by write time.
async function executeChunkedRaw<T>(
  tx: UppercaseNamesTx,
  batches: T[][],
  buildSql: (batch: T[]) => Prisma.Sql,
): Promise<number> {
  let affected = 0;
  for (const batch of batches) {
    affected += await tx.$executeRaw(buildSql(batch));
  }
  return affected;
}

export function parseArgs(argv: string[]): { apply: boolean; confirmDb: string | null } {
  const apply = argv.includes("--apply");
  const confirmArg = argv.find((a) => a.startsWith("--confirm-db="));
  return { apply, confirmDb: confirmArg ? confirmArg.slice("--confirm-db=".length) : null };
}

function printFieldSamples(plan: { id: string; value: string }[], beforeById: Map<string, string | null>) {
  for (const update of plan.slice(0, SAMPLE_SIZE)) {
    console.log(`  sample: "${beforeById.get(update.id)}" -> "${update.value}"`);
  }
  if (plan.length > SAMPLE_SIZE) {
    const randomPicks = sampleRandom(plan.slice(SAMPLE_SIZE), SAMPLE_SIZE);
    for (const update of randomPicks) {
      console.log(`  random sample: "${beforeById.get(update.id)}" -> "${update.value}"`);
    }
  }
}

// Returned regardless of dry-run vs. apply, so a caller (scripts/verify-scale.ts,
// in particular) can check exact counts — e.g. that a second --apply run
// changed 0 rows — without scraping console output.
export interface RunSummary {
  wrote: boolean;
  statementCount: number;
  vaDeleted: boolean;
  artistsRenamed: number;
  collisionGroups: number;
  catalogNumberUpdates: number;
  contentsUpdates: number;
  primaryArtistNameResyncs: number;
  // Rows planned but not written because their value had already changed
  // (by something other than this run) between the plan being read and the
  // write attempting it — the optimistic-concurrency guard on every write
  // skips exactly these rather than overwriting them with a stale value.
  // Always 0 on a dry run (nothing has been attempted yet to skip).
  // Never silently dropped: a skip is safe (the next idempotent run picks
  // the row up correctly against whatever is there now), but it must stay
  // visible, not vanish into "fewer rows than planned" with no explanation.
  artistsRenamedSkipped: number;
  primaryArtistNameResyncsSkipped: number;
  catalogNumberUpdatesSkipped: number;
  contentsUpdatesSkipped: number;
}

export async function runUppercaseNames(
  prisma: UppercaseNamesDelegate,
  databaseUrl: string | undefined,
  options: { apply: boolean; confirmDb: string | null },
): Promise<RunSummary> {
  const { apply, confirmDb } = options;

  let dbName = "(unresolvable)";
  let host = "(unresolvable)";
  try {
    ({ name: dbName, host } = parseDatabaseUrl(databaseUrl ?? ""));
  } catch {
    // Left as "(unresolvable)" — validateConfirmDb below gives the real
    // error message when --apply is set; a dry run just prints this as-is.
  }
  console.log(`Target database: "${dbName}" @ ${host}`);
  console.log(apply ? "--apply is set: this run WILL write." : "Dry run (no --apply): read-only.");

  if (apply) {
    const check = validateConfirmDb(databaseUrl, confirmDb);
    if (!check.ok) throw new Error(check.error);
  }

  // --- Step 1: Various Artists cleanup, before the generic artist pass ---
  const artistRows: ArtistRow[] = await prisma.artist.findMany({
    where: {},
    select: { id: true, name: true, normalizedName: true },
  });
  const linkCountRows = await prisma.productArtist.groupBy({
    by: ["artistId"],
    _count: { artistId: true },
  });
  const artistLinkCounts = new Map(linkCountRows.map((r) => [r.artistId, r._count.artistId]));

  const vaCleanup = planVariousArtistsCleanup(artistRows, artistLinkCounts);
  if (vaCleanup.action === "none") {
    console.log("Various Artists cleanup: nothing to do (at most one VA-named row).");
  } else if (vaCleanup.action === "abort") {
    console.error(
      `Various Artists cleanup ABORTED (this step only, run continues): ${vaCleanup.reason}`,
    );
  } else {
    console.log(
      `Various Artists cleanup: will delete the unlinked legacy row "${vaCleanup.legacyRow.name}" ` +
        `(id ${vaCleanup.legacyRow.id}, 0 product links).`,
    );
  }
  const liveArtistRows =
    vaCleanup.action === "delete"
      ? artistRows.filter((r) => r.id !== vaCleanup.legacyRow.id)
      : artistRows;
  const oldNameByArtistId = new Map(liveArtistRows.map((r) => [r.id, r.name]));

  // --- Step 2: generic artist uppercase ---
  const artistPlan = planArtistUppercase(liveArtistRows);
  console.log(
    `Artist: ${artistPlan.toUpdate.length} to update, ${artistPlan.alreadyCorrect} already correct, ` +
      `${artistPlan.collisions.length} collision group(s).`,
  );
  // Collisions are always read-only (ids, names, real link counts) — this
  // script never merges Artist rows or moves ProductArtist links. Resolving
  // one is a manual decision (rename or delete one row by hand).
  for (const collision of artistPlan.collisions) {
    const rowsDescription = collision.rows
      .map((r) => `"${r.name}" (id ${r.id}, ${artistLinkCounts.get(r.id) ?? 0} links)`)
      .join(" vs. ");
    console.error(`  COLLISION, skipped: ${rowsDescription} would all become "${collision.targetName}".`);
  }
  for (const update of artistPlan.toUpdate.slice(0, SAMPLE_SIZE)) {
    console.log(`  sample: "${oldNameByArtistId.get(update.id)}" -> "${update.name}"`);
  }

  // --- Step 3: Product.catalogNumber / Product.contents ---
  // Explicit `where: {}` (flat select, zero bind params regardless of
  // scale — this query was always safe) satisfies the shape guard in
  // scripts/uppercase-names.test.ts, which requires every product.findMany
  // call to carry an explicit `where`.
  const productsForFields = (await prisma.product.findMany({
    where: {},
    select: { id: true, catalogNumber: true, contents: true },
  })) as { id: string; catalogNumber: string | null; contents: string | null }[];
  const catalogNumberById = new Map(productsForFields.map((p) => [p.id, p.catalogNumber]));
  const contentsById = new Map(productsForFields.map((p) => [p.id, p.contents]));
  const catalogNumberPlan = planFieldUppercase(
    productsForFields.filter((p) => p.catalogNumber !== null).map((p) => ({ id: p.id, value: p.catalogNumber! })),
  );
  const contentsPlan = planFieldUppercase(
    productsForFields.filter((p) => p.contents !== null).map((p) => ({ id: p.id, value: p.contents! })),
  );
  console.log(`Product.catalogNumber: ${catalogNumberPlan.length} to update.`);
  printFieldSamples(catalogNumberPlan, catalogNumberById);
  console.log(`Product.contents: ${contentsPlan.length} to update.`);
  printFieldSamples(contentsPlan, contentsById);

  // --- Step 4: Product.primaryArtistName resync, depends on step 2 ---
  // Scoped to the small set of artists actually renamed this run — never an
  // unfiltered scan of the whole Product table (the root cause of the
  // P2035 crash this fixes). Bounded further by chunking both the artistId
  // and productId IN-lists, so this stays safe even if a future run renamed
  // far more than today's handful of artists.
  const newNameByArtistId = new Map(artistPlan.toUpdate.map((u) => [u.id, u.name]));
  const renamedArtistIds = artistPlan.toUpdate.map((u) => u.id);

  const affectedLinks: { productId: string; artistId: string }[] = [];
  for (const idsChunk of chunk(renamedArtistIds, BATCH_SIZE)) {
    affectedLinks.push(
      ...(await prisma.productArtist.findMany({
        where: { position: 0, artistId: { in: idsChunk } },
        select: { productId: true, artistId: true },
      })),
    );
  }
  const artistIdByProductId = new Map(affectedLinks.map((l) => [l.productId, l.artistId]));
  const affectedProductIds = [...artistIdByProductId.keys()];

  const productsForResync: { id: string; primaryArtistName: string }[] = [];
  for (const idsChunk of chunk(affectedProductIds, BATCH_SIZE)) {
    productsForResync.push(
      ...((await prisma.product.findMany({
        where: { id: { in: idsChunk } },
        select: { id: true, primaryArtistName: true },
      })) as { id: string; primaryArtistName: string }[]),
    );
  }
  const oldPrimaryArtistNameById = new Map(productsForResync.map((p) => [p.id, p.primaryArtistName]));
  const resyncPlan = planPrimaryArtistNameResync(
    productsForResync.map((p) => ({
      id: p.id,
      primaryArtistName: p.primaryArtistName,
      primaryArtistId: artistIdByProductId.get(p.id)!,
    })),
    newNameByArtistId,
  );
  console.log(`Product.primaryArtistName: ${resyncPlan.length} to resync.`);

  const summary: RunSummary = {
    wrote: false,
    statementCount: 0,
    vaDeleted: vaCleanup.action === "delete",
    artistsRenamed: artistPlan.toUpdate.length,
    collisionGroups: artistPlan.collisions.length,
    catalogNumberUpdates: catalogNumberPlan.length,
    contentsUpdates: contentsPlan.length,
    primaryArtistNameResyncs: resyncPlan.length,
    artistsRenamedSkipped: 0,
    primaryArtistNameResyncsSkipped: 0,
    catalogNumberUpdatesSkipped: 0,
    contentsUpdatesSkipped: 0,
  };

  if (!apply) {
    console.log("Dry run complete — no changes written. Re-run with --apply --confirm-db=<name> to write.");
    return summary;
  }

  // Chunked up front, outside the transaction callback — Prisma's
  // interactive-transaction callback can be re-invoked on a retryable
  // failure (e.g. a serialization error), so statementCount must be a
  // deterministic count of the work planned, never a mutable counter
  // incremented inside the (possibly-retried) callback itself.
  const artistRenameChunks = chunk(artistPlan.toUpdate, BATCH_SIZE);
  const resyncChunks = chunk(resyncPlan, BATCH_SIZE);
  const catalogNumberChunks = chunk(catalogNumberPlan, BATCH_SIZE);
  const contentsChunks = chunk(contentsPlan, BATCH_SIZE);
  const statementCount =
    (vaCleanup.action === "delete" ? 1 : 0) +
    artistRenameChunks.length +
    resyncChunks.length +
    catalogNumberChunks.length +
    contentsChunks.length;

  // Every write below guards with `WHERE <column> = v.old_value` (an
  // optimistic-concurrency check against the exact pre-transaction snapshot
  // value), not `IS DISTINCT FROM <new value>` — the latter only skips a
  // true no-op; it does nothing to stop an admin's own concurrent edit
  // (landing between the read above and this write, inside the up-to-
  // 10-minute transaction) from being silently overwritten with this run's
  // stale planned value, since the admin's new value would also differ
  // from the target and the guard would still fire. Matching on the old
  // value means: if nothing has changed since the plan was read, write the
  // new value; if something changed, skip this row entirely and let the
  // next (idempotent) run recompute it correctly against whatever is there
  // now.
  //
  // `updatedAt` is set explicitly on the Artist rename only — a Prisma
  // Client-side behavior normal .update() calls apply automatically, which
  // raw SQL does not, and nothing in this codebase reads Artist.updatedAt,
  // so matching that behavior is harmless. Deliberately NOT set on any of
  // the three Product writes below: lib/catalog.ts's isRestock() treats
  // `updatedAt - createdAt > 60s` as "recently restocked", consumed by the
  // public catalog API, the stock listing/detail pages' restock badge, and
  // app/sitemap.ts's lastModified — bumping it for a pure case-
  // normalization pass would falsely flag most of the catalog as just
  // restocked, sitewide, with no way to clear it. Confirmed by reading
  // every genuine reader of each field, not assumed.
  let artistsRenamed = 0;
  let primaryArtistNameResyncs = 0;
  let catalogNumberUpdates = 0;
  let contentsUpdates = 0;

  await prisma.$transaction(
    async (tx) => {
      if (vaCleanup.action === "delete") {
        await tx.artist.delete({ where: { id: vaCleanup.legacyRow.id } });
      }
      artistsRenamed = await executeChunkedRaw(tx, artistRenameChunks, (batch) => {
        const values = batch.map(
          (u) =>
            Prisma.sql`(${u.id}::text, ${oldNameByArtistId.get(u.id)!}::text, ${u.name}::text, ${u.normalizedName}::text)`,
        );
        return Prisma.sql`
          UPDATE "Artist" AS a
          SET name = v.new_name, "normalizedName" = v."normalizedName", "updatedAt" = now()
          FROM (VALUES ${Prisma.join(values)}) AS v(id, old_name, new_name, "normalizedName")
          WHERE a.id = v.id AND a.name = v.old_name
        `;
      });
      primaryArtistNameResyncs = await executeChunkedRaw(tx, resyncChunks, (batch) => {
        const values = batch.map(
          (u) =>
            Prisma.sql`(${u.id}::text, ${oldPrimaryArtistNameById.get(u.id)!}::text, ${u.primaryArtistName}::text)`,
        );
        return Prisma.sql`
          UPDATE "Product" AS p
          SET "primaryArtistName" = v.new_name
          FROM (VALUES ${Prisma.join(values)}) AS v(id, old_name, new_name)
          WHERE p.id = v.id AND p."primaryArtistName" = v.old_name
        `;
      });
      catalogNumberUpdates = await executeChunkedRaw(tx, catalogNumberChunks, (batch) => {
        const values = batch.map(
          (u) => Prisma.sql`(${u.id}::text, ${catalogNumberById.get(u.id)!}::text, ${u.value}::text)`,
        );
        return Prisma.sql`
          UPDATE "Product" AS p
          SET "catalogNumber" = v.new_value
          FROM (VALUES ${Prisma.join(values)}) AS v(id, old_value, new_value)
          WHERE p.id = v.id AND p."catalogNumber" = v.old_value
        `;
      });
      contentsUpdates = await executeChunkedRaw(tx, contentsChunks, (batch) => {
        const values = batch.map(
          (u) => Prisma.sql`(${u.id}::text, ${contentsById.get(u.id)!}::text, ${u.value}::text)`,
        );
        return Prisma.sql`
          UPDATE "Product" AS p
          SET "contents" = v.new_value
          FROM (VALUES ${Prisma.join(values)}) AS v(id, old_value, new_value)
          WHERE p.id = v.id AND p."contents" = v.old_value
        `;
      });
    },
    { timeout: TRANSACTION_TIMEOUT_MS, maxWait: TRANSACTION_MAX_WAIT_MS },
  );

  // Any row planned but not written had its value changed by something
  // else between the plan being read and the write attempting it — the
  // optimistic-concurrency guard above skipped it rather than overwriting
  // it. Always printed, even when 0, so a skip is never invisible: it's
  // safe (picked up correctly by the next run), but must stay visible.
  const artistsRenamedSkipped = artistPlan.toUpdate.length - artistsRenamed;
  const primaryArtistNameResyncsSkipped = resyncPlan.length - primaryArtistNameResyncs;
  const catalogNumberUpdatesSkipped = catalogNumberPlan.length - catalogNumberUpdates;
  const contentsUpdatesSkipped = contentsPlan.length - contentsUpdates;
  const totalSkipped =
    artistsRenamedSkipped +
    primaryArtistNameResyncsSkipped +
    catalogNumberUpdatesSkipped +
    contentsUpdatesSkipped;

  console.log(
    `Applied via ${statementCount} SQL statement(s) in one transaction: ` +
      `${vaCleanup.action === "delete" ? 1 : 0} VA row(s) deleted, ` +
      `${artistsRenamed} artist(s) renamed (${artistsRenamedSkipped} skipped), ` +
      `${primaryArtistNameResyncs} primaryArtistName resync(s) (${primaryArtistNameResyncsSkipped} skipped), ` +
      `${catalogNumberUpdates} catalogNumber(s) (${catalogNumberUpdatesSkipped} skipped), ` +
      `${contentsUpdates} contents field(s) (${contentsUpdatesSkipped} skipped).`,
  );
  if (totalSkipped > 0) {
    console.log(
      `${totalSkipped} row(s) changed since this run's plan was read and were skipped, not overwritten — ` +
        "re-run this script to pick them up against their current value.",
    );
  }

  return {
    ...summary,
    wrote: true,
    statementCount,
    artistsRenamed,
    primaryArtistNameResyncs,
    catalogNumberUpdates,
    contentsUpdates,
    artistsRenamedSkipped,
    primaryArtistNameResyncsSkipped,
    catalogNumberUpdatesSkipped,
    contentsUpdatesSkipped,
  };
}

// Guarded: scripts/uppercase-names.test.ts and scripts/verify-scale.ts both
// import runUppercaseNames from this module for testability — without this
// check, that import alone would also execute main() below, running a real
// dry run against whatever DATABASE_URL happens to be set (confirmed by
// /code-review: it ran against the real antenne_tilburg dev database on
// every `npm test`). Only run main() when this file is the actual CLI
// entrypoint (`npx tsx scripts/uppercase-names.ts`), never on import.
const isCliEntrypoint = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (isCliEntrypoint) {
  const prisma = new PrismaClient();

  async function main() {
    await runUppercaseNames(prisma, process.env.DATABASE_URL, parseArgs(process.argv.slice(2)));
  }

  main()
    .catch((error) => {
      console.error(error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
