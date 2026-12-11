import documentsClient from "@/lib/appDocumentsClient";
import { BlogRepository } from "@/repositories/blog.repo";
import { NextRequest, NextResponse } from "next/server";
import { ensureCmsAdmin } from "@/lib/cms/ensure-admin";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  // Admin-only: CMS slug check (would reveal draft slugs).
  const adminCheck = await ensureCmsAdmin();
  if (!adminCheck.ok) return adminCheck.response;

  try {
    const { slug } = await params;
    const excludeId = req.nextUrl.searchParams.get("excludeId") ?? undefined;
    const repo = new BlogRepository(documentsClient);

    const existing = await repo.findBlogBySlug(slug);
    if (!existing) {
      return NextResponse.json({ available: true }, { status: 200 });
    }

    const isCurrent = excludeId && existing.id === excludeId;
    return NextResponse.json({ available: Boolean(isCurrent) }, { status: 200 });
  } catch (error) {
    console.error("Failed to validate slug:", error);
    return NextResponse.json({ message: "Failed to validate slug." }, { status: 500 });
  }
}
