import { NextResponse } from "next/server";

/**
 * Retired (Dec 2026): The user referral program has ended.
 * Referrals are partners-only now (Partner Program v1, /partner).
 * The previous implementation is in git history.
 */
export async function GET() {
  return NextResponse.json(
    { ok: false, offer: null, reason: "retired", message: "The user referral program has ended." },
    { status: 410 },
  );
}
