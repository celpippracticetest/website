import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRequestContext } from "@/lib/auth/request-auth";
import { partnerOfferForCookie, partnerOfferForUser } from "@/lib/partners/attribution";
import { PARTNER_REF_COOKIE } from "@/lib/partners/constants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — the partner offer for this visitor (green banner, partner prices).
 * Signed in: referred + never paid (a pending link cookie is saved to the
 * account here, covering sign-up and logged-in clicks). Signed out: a valid
 * cpt_ref cookie. { offer: null } otherwise.
 */
export async function GET(req: NextRequest) {
  const cookieCode = req.cookies.get(PARTNER_REF_COOKIE)?.value ?? null;
  try {
    const ctx = await getAuthenticatedRequestContext(req).catch(() => null);
    const offer = ctx
      ? await partnerOfferForUser({
          userId: ctx.userId,
          metadata: (ctx.user.publicMetadata ?? {}) as Record<string, unknown>,
          cookieCode,
        })
      : await partnerOfferForCookie(cookieCode);
    return NextResponse.json(
      { offer: offer ? { name: offer.partner.name, code: offer.partner.code } : null },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("[partners/offer]", error);
    return NextResponse.json({ offer: null });
  }
}
