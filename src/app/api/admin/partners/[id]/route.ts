import { NextRequest, NextResponse } from "next/server";
import { ensureCmsAdmin } from "@/lib/cms/ensure-admin";
import { updatePartner } from "@/lib/partners/admin";

export const runtime = "nodejs";

/** PATCH — name, payout method, payout email, or status (pause/resume). The code can't change. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await ensureCmsAdmin();
  if (!gate.ok) return gate.response;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  try {
    const partner = await updatePartner(id, {
      name: body.name,
      payoutEmail: body.payoutEmail,
      payoutMethod:
        body.payoutMethod === "international" || body.payoutMethod === "etransfer"
          ? body.payoutMethod
          : undefined,
      status: body.status === "active" || body.status === "paused" ? body.status : undefined,
    });
    return NextResponse.json({ partner });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
