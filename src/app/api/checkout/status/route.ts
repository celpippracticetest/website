import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET ?session_id=cs_... — { paid } for the /success page while a delayed
 * payment (e.g. UPI) is pending. Returns only a boolean.
 */
export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("session_id")?.trim() ?? "";
  if (!sessionId.startsWith("cs_")) {
    return NextResponse.json({ paid: false }, { status: 400 });
  }
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const paid = session.status === "complete" && session.payment_status !== "unpaid";
    return NextResponse.json({ paid }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ paid: false }, { status: 404 });
  }
}
