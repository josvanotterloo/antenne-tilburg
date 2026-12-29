// @vitest-environment node
import { describe, it, expect } from "vitest";

import { parsePostInput } from "@/lib/post-input";

const VALID = {
  title: "  New Arrivals This Week  ",
  body: "Some body text.",
  coverImage: "https://x/y.jpg",
  status: "PUBLISHED",
  seoTitle: "SEO title",
  seoDescription: "  ",
};

describe("parsePostInput", () => {
  it("accepts valid input", () => {
    const r = parsePostInput(VALID);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({
      title: "New Arrivals This Week",
      body: "Some body text.",
      coverImage: "https://x/y.jpg",
      status: "PUBLISHED",
      seoTitle: "SEO title",
      seoDescription: null, // blank → null
    });
  });

  // The admin form no longer sends `slug` at all — deriving one from the
  // title when it's absent is now the POST route's job (it needs to check
  // for a collision first), not the parser's. See
  // docs/features/admin-blog-posts.md.
  it("leaves slug undefined when the key is absent", () => {
    const r = parsePostInput(VALID);
    expect(r.ok && r.data.slug).toBeUndefined();
  });

  // Same rule for the SEO fields, mirroring lib/supplier-input.ts's `contact`.
  it("leaves seoTitle and seoDescription undefined when their keys are absent", () => {
    const r = parsePostInput({ title: "Hi", body: "Text" });
    expect(r.ok && r.data.seoTitle).toBeUndefined();
    expect(r.ok && r.data.seoDescription).toBeUndefined();
  });

  it("slugifies an explicit slug when provided", () => {
    const r = parsePostInput({ ...VALID, slug: "Custom Slug!" });
    expect(r.ok && r.data.slug).toBe("custom-slug");
  });

  it("defaults status to DRAFT when absent or invalid", () => {
    expect(parsePostInput({ ...VALID, status: undefined }).ok).toBe(true);
    const r = parsePostInput({ ...VALID, status: undefined });
    expect(r.ok && r.data.status).toBe("DRAFT");
    const r2 = parsePostInput({ ...VALID, status: "WEIRD" });
    expect(r2.ok && r2.data.status).toBe("DRAFT");
  });

  it.each([
    ["title", { ...VALID, title: "  " }],
    ["body", { ...VALID, body: "" }],
  ])("rejects missing %s", (_f, body) => {
    expect(parsePostInput(body).ok).toBe(false);
  });

  it("rejects a title that produces an empty slug", () => {
    expect(parsePostInput({ ...VALID, title: "!!!", slug: "" }).ok).toBe(false);
  });

  it("falls back to the title when the explicit slug is unsluggable", () => {
    const r = parsePostInput({ ...VALID, title: "Hello", slug: "!!!" });
    expect(r.ok && r.data.slug).toBe("hello");
  });
});
