import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getResendClient, sendResendHtmlEmail } from "@/lib/email/resend-client";
import { SITE_SUPPORT_EMAIL } from "@/lib/seo/siteSchema";

export const runtime = "nodejs";

const Body = z.object({
  fullName: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(200),
  platform: z.string().trim().min(1).max(100),
  profileLink: z.string().trim().min(1).max(500),
  audienceSize: z.string().trim().min(1).max(100),
  audienceLocation: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(3000).optional().default(""),
});

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);

/** POST — partner invite request from /partners. Emails the admin; creates no account or partner. */
export async function POST(req: NextRequest) {
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Please fill in every required field." }, { status: 400 });
  }
  if (!getResendClient()) {
    return NextResponse.json({ error: "Email isn't configured. Please try again later." }, { status: 500 });
  }
  const d = parsed.data;
  const rows: [string, string][] = [
    ["Full name", d.fullName],
    ["Email", d.email],
    ["Main platform", d.platform],
    ["Channel or profile link", d.profileLink],
    ["Audience size", d.audienceSize],
    ["Where most of the audience lives", d.audienceLocation],
    ["Anything else", d.notes || "—"],
  ];
  try {
    await sendResendHtmlEmail({
      to: process.env.ADMIN_EMAIL || SITE_SUPPORT_EMAIL,
      subject: `Partner invite request: ${d.fullName} (${d.platform})`,
      html: `<h2>New partner invite request</h2><table cellpadding="6">${rows
        .map(([k, v]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(v)}</td></tr>`)
        .join("")}</table>`,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[partners/request]", error);
    return NextResponse.json({ error: "Couldn't send your request. Please try again." }, { status: 500 });
  }
}
