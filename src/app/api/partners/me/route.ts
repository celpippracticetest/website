import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRequestContext } from "@/lib/auth/request-auth";
import { findPartnerByUserId } from "@/lib/partners/store";
import { owedCad } from "@/lib/partners/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — { partner: { code, owedCad } } for partners (account menu item), else { partner: null }. */
export async function GET(req: NextRequest) {
  const ctx = await getAuthenticatedRequestContext(req).catch(() => null);
  if (!ctx) return NextResponse.json({ partner: null }, { status: 401 });
  try {
    const partner = await findPartnerByUserId(ctx.userId);
    if (!partner) return NextResponse.json({ partner: null });
    return NextResponse.json(
      { partner: { code: partner.code, owedCad: await owedCad(partner.id) } },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("[partners/me]", error);
    return NextResponse.json({ partner: null });
  }
}
