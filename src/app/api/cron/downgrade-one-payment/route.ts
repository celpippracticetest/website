import { NextResponse } from "next/server";
import { CheckoutRepository } from "@/repositories/checkout.repo";
import documentsClient from "@/lib/appDocumentsClient";

export async function GET(req: Request) {
  // Vercel Cron sends "Authorization: Bearer $CRON_SECRET" when CRON_SECRET is set.
  // Enforced whenever the secret is configured; set it in Vercel to lock this down.
  // Not trimmed: Vercel sends the raw value, so trimming would reject it if it has whitespace.
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const repo = new CheckoutRepository(documentsClient);
  const expired = await repo.findExpiredOneTimers();

  for (const { sessionId, userId } of expired) {
    await repo.updateStatus(sessionId, "cancelled");
  }

  return NextResponse.json({ success: true });
}
