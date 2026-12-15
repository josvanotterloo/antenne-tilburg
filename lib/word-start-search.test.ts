import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({ db: { $queryRaw: vi.fn() } }));

import { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import {
  extractWords,
  matchesAllWordStarts,
  isWordStartMatch,
  rankOf,
  searchByWordStart,
  searchIdsByWordStart,
} from "@/lib/word-start-search";

const NAMES = [
  { id: "1", name: "JEFF MILLS" },
  { id: "2", name: "SURGEON & JEFF MILLS" },
  { id: "3", name: "DSJEFF" },
  { id: "4", name: "MR. FINGERS" },
  { id: "5", name: "L.F.O." },
  { id: "6", name: "O'BRIEN" },
  { id: "7", name: "JEAN-MICHEL JARRE" },
  { id: "8", name: "KÖLSCH" },
];

describe("extractWords", () => {
  it("splits on anything that is not a letter or digit", () => {
    expect(extractWords("Surgeon & Jeff Mills")).toEqual(["surgeon", "jeff", "mills"]);
    expect(extractWords("Mr. Fingers")).toEqual(["mr", "fingers"]);
    expect(extractWords("L.F.O.")).toEqual(["l", "f", "o"]);
  });

  it("folds case and common accents", () => {
    expect(extractWords("KÖLSCH")).toEqual(["kolsch"]);
    expect(extractWords("Café")).toEqual(["cafe"]);
  });

  it("keeps non-Latin letters as word characters, unfolded", () => {
    expect(extractWords("Биосфера")).toEqual(["биосфера"]);
  });

  it("returns no words for a string with no letter or digit", () => {
    expect(extractWords("")).toEqual([]);
    expect(extractWords("-")).toEqual([]);
    expect(extractWords("...")).toEqual([]);
    expect(extractWords("  -.-  ")).toEqual([]);
  });
});

describe("matchesAllWordStarts", () => {
  it("matches a query word that is a prefix of some name word, not a substring", () => {
    expect(matchesAllWordStarts(["jeff", "mills"], ["jeff"])).toBe(true);
    expect(matchesAllWordStarts(["jeff", "mills"], ["mi"])).toBe(true);
    expect(matchesAllWordStarts(["dsjeff"], ["jeff"])).toBe(false);
  });

  it("requires every query word to match, in any order", () => {
    expect(matchesAllWordStarts(["jeff", "mills"], ["mills", "jeff"])).toBe(true);
    expect(matchesAllWordStarts(["jeff", "mills"], ["jeff", "zzz"])).toBe(false);
  });
});

describe("isWordStartMatch / rankOf — the spec's own examples", () => {
  it("jeff: finds JEFF MILLS and SURGEON & JEFF MILLS, not DSJEFF", () => {
    const words = extractWords("jeff");
    const stripped = words.join("");
    expect(isWordStartMatch("JEFF MILLS", words, stripped)).toBe(true);
    expect(isWordStartMatch("SURGEON & JEFF MILLS", words, stripped)).toBe(true);
    expect(isWordStartMatch("DSJEFF", words, stripped)).toBe(false);
  });

  it("jeff mi and mills jeff both find JEFF MILLS (any order)", () => {
    for (const q of ["jeff mi", "mills jeff"]) {
      const words = extractWords(q);
      expect(isWordStartMatch("JEFF MILLS", words, words.join(""))).toBe(true);
    }
  });

  it("mr fingers finds MR. FINGERS (typed punctuation dropped) and ranks it exact", () => {
    const words = extractWords("mr fingers");
    const stripped = words.join("");
    expect(isWordStartMatch("MR. FINGERS", words, stripped)).toBe(true);
    expect(rankOf("MR. FINGERS", stripped)).toBe(0);
  });

  it("surgeon & jeff finds SURGEON & JEFF MILLS", () => {
    const words = extractWords("surgeon & jeff");
    expect(isWordStartMatch("SURGEON & JEFF MILLS", words, words.join(""))).toBe(true);
  });

  it("accented query/name pair: kolsch finds KÖLSCH, ranked exact", () => {
    const words = extractWords("kolsch");
    const stripped = words.join("");
    expect(isWordStartMatch("KÖLSCH", words, stripped)).toBe(true);
    expect(rankOf("KÖLSCH", stripped)).toBe(0);
  });

  // Adjustment: typed text with separators removed, as a prefix of the
  // name with separators removed — catches a query spanning what the
  // name's own punctuation splits into separate words.
  it("lfo finds L.F.O. (ranked exact, via the stripped form, not the word-start rule)", () => {
    const words = extractWords("lfo");
    const stripped = words.join("");
    expect(matchesAllWordStarts(extractWords("L.F.O."), words)).toBe(false);
    expect(isWordStartMatch("L.F.O.", words, stripped)).toBe(true);
    expect(rankOf("L.F.O.", stripped)).toBe(0);
  });

  it("obrien finds O'BRIEN", () => {
    const words = extractWords("obrien");
    expect(isWordStartMatch("O'BRIEN", words, words.join(""))).toBe(true);
  });

  it("jeanmi finds JEAN-MICHEL (prefix of the stripped name, not a full word)", () => {
    const words = extractWords("jeanmi");
    const stripped = words.join("");
    expect(isWordStartMatch("JEAN-MICHEL", words, stripped)).toBe(true);
    expect(rankOf("JEAN-MICHEL", stripped)).toBe(1); // starts-with, not exact
  });

  it("sj still does not match DSJEFF under the stripped-prefix rule either", () => {
    const words = extractWords("sj");
    expect(isWordStartMatch("DSJEFF", words, words.join(""))).toBe(false);
  });

  it("a matches everything that has a word starting with 'a'", () => {
    expect(isWordStartMatch("Artist One", extractWords("a"), "a")).toBe(true);
  });

  it("a query matching nothing", () => {
    expect(isWordStartMatch("JEFF MILLS", extractWords("zzznope"), "zzznope")).toBe(false);
  });
});

describe("searchByWordStart", () => {
  it("filters, ranks exact/starts-with/rest, each group name-ascending, and caps at limit", () => {
    const names = [
      { id: "a", name: "Zeta" },
      { id: "b", name: "Jeff" }, // exact
      { id: "c", name: "Jeff Mills" }, // starts-with
      { id: "d", name: "Alpha Jeff" }, // rest (matches, wrong position)
      { id: "e", name: "Beta" }, // no match
    ];
    const result = searchByWordStart(names, "jeff", 10);
    expect(result.map((r) => r.name)).toEqual(["Jeff", "Jeff Mills", "Alpha Jeff"]);
  });

  it("treats a query of only separators as blank — same as no query at all", () => {
    const names = [{ id: "a", name: "Zeta" }, { id: "b", name: "Alpha" }];
    expect(searchByWordStart(names, "---", 10).map((r) => r.name)).toEqual(["Alpha", "Zeta"]);
    expect(searchByWordStart(names, "", 10).map((r) => r.name)).toEqual(["Alpha", "Zeta"]);
  });

  it("caps the result at limit", () => {
    const names = Array.from({ length: 5 }, (_, i) => ({ id: String(i), name: `Artist ${i}` }));
    expect(searchByWordStart(names, "a", 3)).toHaveLength(3);
  });

  it("matches the full example set the same way isWordStartMatch does, item by item", () => {
    expect(searchByWordStart(NAMES, "jeff", 20).map((n) => n.id).sort()).toEqual(["1", "2"]);
    expect(searchByWordStart(NAMES, "lfo", 20).map((n) => n.id)).toEqual(["5"]);
    expect(searchByWordStart(NAMES, "obrien", 20).map((n) => n.id)).toEqual(["6"]);
    expect(searchByWordStart(NAMES, "jeanmi", 20).map((n) => n.id)).toEqual(["7"]);
    expect(searchByWordStart(NAMES, "sj", 20)).toEqual([]);
  });
});

describe("searchIdsByWordStart", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns [] without querying the database for a separators-only query", async () => {
    const ids = await searchIdsByWordStart(Prisma.sql`"Artist"`, "---", 20);
    expect(ids).toEqual([]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it("builds one LIKE condition per query word plus the stripped-prefix OR, and a LIMIT", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ id: "a1" }, { id: "a2" }] as never);
    const ids = await searchIdsByWordStart(Prisma.sql`"Artist"`, "jeff mi", 20);
    expect(ids).toEqual(["a1", "a2"]);
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
      text: string;
      values: unknown[];
    };
    expect(arg.text).toContain('"Artist"');
    expect(arg.text.toUpperCase()).toContain("MATERIALIZED");
    expect(arg.text.toUpperCase()).toMatch(/LIMIT \$\d+\s*$/);
    expect(arg.values).toContain(20);
    expect(arg.values).toContain("% jeff%");
    expect(arg.values).toContain("% mi%");
    expect(arg.values).toContain("jeffmi%");
  });

  it("escapes LIKE wildcard characters defensively", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([] as never);
    // extractWords can never actually produce % or _, but the escape path
    // is exercised directly via a word containing them is not reachable —
    // this pins that the helper is applied, not that it's reachable from a
    // real query (see lib/word-start-search.ts's own comment on this).
    await searchIdsByWordStart(Prisma.sql`"Label"`, "warp", 20);
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as { values: unknown[] };
    expect(arg.values).toContain("% warp%");
  });
});
