import { NextRequest, NextResponse } from "next/server";
import { ensureCmsAdmin } from "@/lib/cms/ensure-admin";
import { markPartnerPaid, payoutsDue } from "@/lib/partners/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — partners owed C$25+ (rows older than 2 days, reversals netted). */
export async function GET() {
  const gate = await ensureCmsAdmin();
  if (!gate.ok) return gate.response;
  const due = await payoutsDue();
  return NextResponse.json({
    due: due.map((d) => ({
      partnerId: d.partner.id,
      name: d.partner.name,
      code: d.partner.code,
      payoutMethod: d.partner.payoutMethod,
      payoutEmail: d.partner.payoutEmail,
      amountCad: d.amountCad,
      rows: d.commissionIds.length,
    })),
  });
}

/** POST { partnerId, reference } — "Mark as Paid". */
export async function POST(req: NextRequest) {
  const gate = await ensureCmsAdmin();
  if (!gate.ok) return gate.response;
  const body = (await req.json().catch(() => ({}))) as { partnerId?: string; reference?: string };
  if (!body.partnerId || !body.reference?.trim()) {
    return NextResponse.json({ error: "Reference is required." }, { status: 400 });
  }
  try {
    const payout = await markPartnerPaid({ partnerId: body.partnerId, reference: body.reference });
    return NextResponse.json({ payout });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
