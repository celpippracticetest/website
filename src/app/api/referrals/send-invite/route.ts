import { NextResponse } from "next/server";

/**
 * Retired (Dec 2026): The user referral program has ended; invites are no longer sent.
 * Referrals are partners-only now (Partner Program v1, /partner).
 * The previous implementation is in git history.
 */
export async function POST() {
  return NextResponse.json(
    { ok: false, reason: "retired", message: "The user referral program has ended; invites are no longer sent." },
    { status: 410 },
  );
}
