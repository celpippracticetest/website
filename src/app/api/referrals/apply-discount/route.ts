import { NextResponse } from "next/server";

/**
 * Retired (Dec 2026): the user referral program has ended; no new 20% referral
 * coupons are created. Referrals are partners-only now (Partner Program v1).
 * The previous implementation is in git history.
 */
export async function POST() {
  return NextResponse.json(
    { ok: false, reason: "retired", message: "The user referral program has ended." },
    { status: 410 },
  );
}
