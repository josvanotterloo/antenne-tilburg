import { slugify } from "@/lib/slug";

// Validation/normalization for blog post create + update. publishedAt is set by
// the route (it depends on the current published state), not here.

export interface PostInput {
  title: string;
  body: string;
  coverImage: string | null;
  status: "DRAFT" | "PUBLISHED";
  // Absent (key omitted) means "the admin form no longer collects this —
  // leave the existing slug alone" (PATCH), or "derive it from the title"
  // (POST, see the route). Present means "use this value, falling back to
  // the title-derived slug if it isn't sluggable" — same as before this
  // field left the form. See docs/features/admin-blog-posts.md.
  slug?: string;
  // Absent means "leave as is", same rule as lib/supplier-input.ts's
  // `contact`. Explicitly sent as "" means "clear it" (normalized to null).
  // The admin UI no longer has these fields and never sends the keys at
  // all, but the API still accepts them for any other caller.
  seoTitle?: string | null;
  seoDescription?: string | null;
}

export type ParseResult =
  | { ok: true; data: PostInput }
  | { ok: false; error: string };

export function parsePostInput(body: unknown): ParseResult {
  const b = (body ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

  const title = str(b.title);
  if (!title) return { ok: false, error: "Title is required" };

  const bodyText = str(b.body);
  if (!bodyText) return { ok: false, error: "Body is required" };

  const status = b.status === "PUBLISHED" ? "PUBLISHED" : "DRAFT";

  const data: PostInput = {
    title,
    body: bodyText,
    coverImage: str(b.coverImage) || null,
    status,
  };

  if ("slug" in b) {
    // Prefer the explicit slug, but fall back to the title if it isn't sluggable.
    const slug = slugify(str(b.slug)) || slugify(title);
    if (!slug) return { ok: false, error: "Could not generate a slug" };
    data.slug = slug;
  }
  if ("seoTitle" in b) {
    data.seoTitle = str(b.seoTitle) || null;
  }
  if ("seoDescription" in b) {
    data.seoDescription = str(b.seoDescription) || null;
  }

  return { ok: true, data };
}
