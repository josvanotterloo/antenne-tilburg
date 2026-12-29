import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { prismaErrorResponse } from "@/lib/prisma-error";
import { parsePostInput } from "@/lib/post-input";
import { slugify } from "@/lib/slug";

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;

  const posts = await db.post.findMany({ orderBy: { createdAt: "desc" } });
  return NextResponse.json(posts);
}

// The admin form no longer has a slug field to work around a collision with,
// so a title-derived slug that's already taken gets "-2", "-3", ... appended
// until one is free, instead of erroring. Bounded well past any realistic
// number of same-titled posts; the P2002 catch below still backstops a race
// between this check and the create.
const MAX_SLUG_SUFFIX = 1000;

async function uniqueSlug(base: string): Promise<string | null> {
  if (!(await db.post.findUnique({ where: { slug: base }, select: { id: true } }))) {
    return base;
  }
  for (let n = 2; n <= MAX_SLUG_SUFFIX; n++) {
    const candidate = `${base}-${n}`;
    if (!(await db.post.findUnique({ where: { slug: candidate }, select: { id: true } }))) {
      return candidate;
    }
  }
  return null;
}

export async function POST(req: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const parsed = parsePostInput(await req.json().catch(() => null));
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const base = parsed.data.slug ?? slugify(parsed.data.title);
  if (!base) {
    return NextResponse.json({ error: "Could not generate a slug" }, { status: 400 });
  }
  const slug = await uniqueSlug(base);
  if (!slug) {
    return NextResponse.json({ error: "Could not find a free slug" }, { status: 409 });
  }

  try {
    const created = await db.post.create({
      data: {
        ...parsed.data,
        slug,
        publishedAt: parsed.data.status === "PUBLISHED" ? new Date() : null,
      },
    });
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    const response = prismaErrorResponse(error, {
      P2002: { status: 409, body: { error: `Slug "${slug}" already exists` } },
    });
    if (response) return response;
    throw error;
  }
}
