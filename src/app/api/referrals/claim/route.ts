import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRequestContext } from "@/lib/auth/request-auth";
import { claimReferralForUser } from "@/lib/referrals/claimReferral";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { code: "REF-XXXXXX" } — attach an invite to the signed-in user (web
 * cookie session or the app's Bearer token) and create their 20% first-payment
 * discount. For the Android app: when it is opened from an invite link
 * (/referral?ref=REF-XXXXXX), call this after sign-up with that `ref`.
 * New, never-paid users only; once per user.
 */
export async function POST(req: NextRequest) {
  const ctx = await getAuthenticatedRequestContext(req);
  if (!ctx) return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { code?: unknown };
  const code = typeof body.code === "string" ? body.code : "";
  try {
    const result = await claimReferralForUser({
      userId: ctx.userId,
      email: (ctx.user as { primaryEmailAddress?: { emailAddress?: string } })
        .primaryEmailAddress?.emailAddress,
      code,
    });
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (error) {
    console.error("[referrals/claim]", error);
    return NextResponse.json({ ok: false, reason: "server_error" }, { status: 500 });
  }
}
