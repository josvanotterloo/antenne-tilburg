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
import { PrismaClient } from "@prisma/client";

import {
  planArtistUppercase,
  planVariousArtistsCleanup,
  planFieldUppercase,
  planPrimaryArtistNameResync,
  validateConfirmDb,
  type ArtistRow,
} from "../lib/uppercase-names";

const prisma = new PrismaClient();

const SAMPLE_SIZE = 5;

function parseArgs(argv: string[]): { apply: boolean; confirmDb: string | null } {
  const apply = argv.includes("--apply");
  const confirmArg = argv.find((a) => a.startsWith("--confirm-db="));
  return { apply, confirmDb: confirmArg ? confirmArg.slice("--confirm-db=".length) : null };
}

async function main() {
  const { apply, confirmDb } = parseArgs(process.argv.slice(2));
  const databaseUrl = process.env.DATABASE_URL;

  let dbName = "(unresolvable)";
  let host = "(unresolvable)";
  try {
    const url = new URL(databaseUrl ?? "");
    dbName = url.pathname.replace(/^\//, "");
    host = url.host;
  } catch {
    // Left as "(unresolvable)" — validateConfirmDb below gives the real
    // error message when --apply is set; a dry run just prints this as-is.
  }
  console.log(`Target database: "${dbName}" @ ${host}`);
  console.log(apply ? "--apply is set: this run WILL write." : "Dry run (no --apply): read-only.");

  if (apply) {
    const check = validateConfirmDb(databaseUrl, confirmDb);
    if (!check.ok) {
      console.error(check.error);
      process.exit(1);
    }
  }

  // --- Step 1: Various Artists cleanup, before the generic artist pass ---
  const artistRows: ArtistRow[] = await prisma.artist.findMany({
    select: { id: true, name: true, normalizedName: true },
  });
  const artistLinkCounts = new Map(
    (
      await prisma.productArtist.groupBy({
        by: ["artistId"],
        _count: { artistId: true },
      })
    ).map((r) => [r.artistId, r._count.artistId]),
  );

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
  // Planning continues against the full row set when cleanup is skipped or
  // aborted — the generic collision detector below then catches the same
  // legacy-vs-live pair as an ordinary collision, a safety net rather than
  // silently writing over it.
  const liveArtistRows =
    vaCleanup.action === "delete"
      ? artistRows.filter((r) => r.id !== vaCleanup.legacyRow.id)
      : artistRows;

  // --- Step 2: generic artist uppercase ---
  const artistPlan = planArtistUppercase(liveArtistRows);
  console.log(
    `Artist: ${artistPlan.toUpdate.length} to update, ${artistPlan.alreadyCorrect} already correct, ` +
      `${artistPlan.collisions.length} collision group(s).`,
  );
  for (const collision of artistPlan.collisions) {
    console.error(
      `  COLLISION, skipped: ${collision.rows
        .map((r) => `"${r.name}" (id ${r.id})`)
        .join(" vs. ")} would all become "${collision.targetName}".`,
    );
  }
  for (const update of artistPlan.toUpdate.slice(0, SAMPLE_SIZE)) {
    const before = liveArtistRows.find((r) => r.id === update.id)!.name;
    console.log(`  sample: "${before}" -> "${update.name}"`);
  }

  // --- Step 3: Product.catalogNumber / Product.contents ---
  const productsForFields = await prisma.product.findMany({
    select: { id: true, catalogNumber: true, contents: true },
  });
  const catalogNumberPlan = planFieldUppercase(
    productsForFields
      .filter((p) => p.catalogNumber !== null)
      .map((p) => ({ id: p.id, value: p.catalogNumber! })),
  );
  const contentsPlan = planFieldUppercase(
    productsForFields
      .filter((p) => p.contents !== null)
      .map((p) => ({ id: p.id, value: p.contents! })),
  );
  console.log(`Product.catalogNumber: ${catalogNumberPlan.length} to update.`);
  for (const update of catalogNumberPlan.slice(0, SAMPLE_SIZE)) {
    const before = productsForFields.find((p) => p.id === update.id)!.catalogNumber;
    console.log(`  sample: "${before}" -> "${update.value}"`);
  }
  console.log(`Product.contents: ${contentsPlan.length} to update.`);
  for (const update of contentsPlan.slice(0, SAMPLE_SIZE)) {
    const before = productsForFields.find((p) => p.id === update.id)!.contents;
    console.log(`  sample: "${before}" -> "${update.value}"`);
  }

  // --- Step 4: Product.primaryArtistName resync, depends on step 2 ---
  const newNameByArtistId = new Map(artistPlan.toUpdate.map((u) => [u.id, u.name]));
  const productsForResync = await prisma.product.findMany({
    select: {
      id: true,
      primaryArtistName: true,
      productArtists: { where: { position: 0 }, select: { artistId: true } },
    },
  });
  const resyncPlan = planPrimaryArtistNameResync(
    productsForResync
      .filter((p) => p.productArtists[0])
      .map((p) => ({
        id: p.id,
        primaryArtistName: p.primaryArtistName,
        primaryArtistId: p.productArtists[0].artistId,
      })),
    newNameByArtistId,
  );
  console.log(`Product.primaryArtistName: ${resyncPlan.length} to resync.`);

  if (!apply) {
    console.log("Dry run complete — no changes written. Re-run with --apply --confirm-db=<name> to write.");
    return;
  }

  await prisma.$transaction([
    ...(vaCleanup.action === "delete"
      ? [prisma.artist.delete({ where: { id: vaCleanup.legacyRow.id } })]
      : []),
    ...artistPlan.toUpdate.map((u) =>
      prisma.artist.update({
        where: { id: u.id },
        data: { name: u.name, normalizedName: u.normalizedName },
      }),
    ),
    ...resyncPlan.map((u) =>
      prisma.product.update({
        where: { id: u.id },
        data: { primaryArtistName: u.primaryArtistName },
      }),
    ),
    ...catalogNumberPlan.map((u) =>
      prisma.product.update({ where: { id: u.id }, data: { catalogNumber: u.value } }),
    ),
    ...contentsPlan.map((u) =>
      prisma.product.update({ where: { id: u.id }, data: { contents: u.value } }),
    ),
  ]);

  console.log(
    `Applied: ${vaCleanup.action === "delete" ? 1 : 0} VA row(s) deleted, ` +
      `${artistPlan.toUpdate.length} artist(s) renamed, ${resyncPlan.length} primaryArtistName resync(s), ` +
      `${catalogNumberPlan.length} catalogNumber(s), ${contentsPlan.length} contents field(s).`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
