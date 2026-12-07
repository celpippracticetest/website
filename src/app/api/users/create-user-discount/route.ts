import { NextResponse } from "next/server";

/**
 * Retired (Dec 2026): The 10% new-user discount has been removed.
 * Referrals are partners-only now (Partner Program v1, /partner).
 * The previous implementation is in git history.
 */
export async function POST() {
  return NextResponse.json(
    { ok: false, reason: "retired", message: "The 10% new-user discount has been removed." },
    { status: 410 },
  );
}
