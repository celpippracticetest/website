import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRequestContext } from "@/lib/auth/request-auth";
import { cleanReferralParam } from "@/lib/referralLink";
import { getOrCreateReferralOffer } from "@/lib/referrals/claimReferral";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — the signed-in user's referral offer ({ offer: null } when there is none).
 * Creates their personal 20% code the first time a referred user asks: referred by
 * an emailed invite to their address, or by the invite link they opened
 * (pendingReferralCode cookie). Used by the login popup; checkout applies the code.
 */
export async function GET(req: NextRequest) {
  const ctx = await getAuthenticatedRequestContext(req);
  if (!ctx) return NextResponse.json({ offer: null }, { status: 401 });
  try {
    const offer = await getOrCreateReferralOffer({
      userId: ctx.userId,
      email: ctx.user.primaryEmailAddress?.emailAddress,
      metadata: (ctx.user.publicMetadata ?? {}) as Record<string, unknown>,
      linkCode: cleanReferralParam(req.cookies.get("pendingReferralCode")?.value),
    });
    return NextResponse.json({ offer }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[referrals/my-offer]", error);
    return NextResponse.json({ offer: null }, { status: 500 });
  }
}
