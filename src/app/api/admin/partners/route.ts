import { NextRequest, NextResponse } from "next/server";
import { ensureCmsAdmin } from "@/lib/cms/ensure-admin";
import { adminPartnerRows, createPartner } from "@/lib/partners/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const gate = await ensureCmsAdmin();
  if (!gate.ok) return gate.response;
  return NextResponse.json({ partners: await adminPartnerRows() });
}

/** POST — add a partner (account must exist); creates the Stripe promotion code. */
export async function POST(req: NextRequest) {
  const gate = await ensureCmsAdmin();
  if (!gate.ok) return gate.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  try {
    const partner = await createPartner({
      email: body.email ?? "",
      name: body.name ?? "",
      code: body.code ?? "",
      payoutMethod: body.payoutMethod === "international" ? "international" : "etransfer",
      payoutEmail: body.payoutEmail ?? "",
    });
    return NextResponse.json({ partner });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
