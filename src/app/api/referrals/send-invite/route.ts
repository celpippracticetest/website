/*
  Professional send-invite endpoint
  - Auth required; inviter must own a referral code
  - Validates input with Zod
  - Builds the invite link server-side from the inviter's own code
  - Resend for transactional email
  - Optional Upstash Redis rate limiting (if envs provided)

  Required envs for email:
    RESEND_API_KEY
    RESEND_FROM_EMAIL or FROM_EMAIL (verified domain in Resend)
  Optional:
    APP_BASE_URL (e.g. https://celpippracticetest.com)
    UPSTASH_REDIS_REST_URL
    UPSTASH_REDIS_REST_TOKEN
*/

import { NextResponse } from "next/server";
import { z } from "zod";
import { appUserAdmin, currentUser } from "@/lib/auth/server-auth";
import { getResendClient, sendResendHtmlEmail } from "@/lib/email/resend-client";
import { buildReferralLink } from "@/lib/referralLink";
import documentsClient from "@/lib/appDocumentsClient";
import { ReferralRepository } from "@/repositories/referral.repo";
import { rememberEmailInvite } from "@/lib/referrals/claimReferral";

export const runtime = "nodejs";
export const dynamic = "force-dynamic"; // ensure server execution

// ---------- Schemas ----------
const BodySchema = z.object({
  email: z.string().email(),
  // Display name from the client (unused; the email uses the account name). Lenient so a
  // long email-as-name can't fail validation.
  name: z.string().max(320).optional(),
  personalMessage: z.string().max(500).optional(),
  // Accepted for compatibility but ignored: the link is always built server-side.
  inviteLink: z.string().max(2048).optional(),
  // Optional sanity check against the inviter's own code ("" when the page had no link yet).
  referralCode: z.string().max(64).optional(),
});

// ---------- Helpers ----------
function jsonError(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>
) {
  return NextResponse.json({ ok: false, code, message, details }, { status });
}

function appBaseUrl(req: Request): string {
  const env = process.env.APP_BASE_URL?.trim();
  if (env) return env.replace(/\/$/, "");
  return new URL(req.url).origin;
}

/** The inviter's referral code from auth metadata, else from the referral codes table. */
async function findOwnReferralCode(
  userId: string,
  metadataCode: unknown,
): Promise<string | null> {
  if (typeof metadataCode === "string" && metadataCode.trim()) {
    return metadataCode.trim();
  }
  const existing = await new ReferralRepository(documentsClient).findOneByUserId(userId);
  return existing?.code ? String(existing.code) : null;
}

function emailHtml({
  toName,
  inviterName,
  link,
  personalMessage,
}: {
  toName?: string;
  inviterName: string;
  link: string;
  personalMessage?: string;
}) {
  const esc = (s: string) => s.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `
  <div style="font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Ubuntu,Arial,sans-serif;max-width:640px;margin:auto;padding:24px">
    <h2 style="margin:0 0 16px">You're invited${
      toName ? ", " + esc(toName) : ""
    } 🎉</h2>
    <p style="line-height:1.7">${esc(
      inviterName
    )} has invited you to join <strong>CELPIP Practice Test</strong>.</p>
    ${
      personalMessage
        ? `<blockquote style="margin:16px 0;padding:12px 16px;border-left:4px solid #ddd;background:#fafafa">${esc(
            personalMessage
          )}</blockquote>`
        : ""
    }
    <p style="margin:20px 0">
      <a href="${link}" style="display:inline-block;text-decoration:none;padding:12px 18px;border-radius:8px;background:#111;color:#fff">Accept Invite</a>
    </p>
    <p style="color:#555;font-size:13px">If the button doesn't work, use this link:<br/><a href="${link}">${link}</a></p>
  </div>`;
}

// ---------- Route ----------
export async function POST(req: Request) {
  try {
    // 1) Auth
    const user = await currentUser();
    if (!user)
      return jsonError(401, "UNAUTHENTICATED", "You must be signed in.");

    // 3) Parse & validate body
    const raw = await req.json().catch(() => ({}));
    const parsed = BodySchema.safeParse(raw);
    if (!parsed.success) {
      return jsonError(400, "BAD_REQUEST", "Invalid request body.", {
        issues: parsed.error.issues,
      });
    }
    const { email, personalMessage, referralCode } = parsed.data;

    // 4) Inviter must own a referral code (created when the referral page loads).
    //    Not gated on `referralActive`: every purchase resets that flag to false
    //    (it doubles as "invitee discount unused"), which blocked paying users.
    const authAdmin = await appUserAdmin();
    const inviter = await authAdmin.users.getUser(user.id);
    const ownCode = await findOwnReferralCode(
      user.id,
      (inviter.publicMetadata as Record<string, unknown>)?.referralCode,
    );
    if (!ownCode) {
      return jsonError(
        403,
        "NO_REFERRAL_CODE",
        "Your referral link isn't ready yet. Reload the page and try again."
      );
    }
    if (referralCode && referralCode !== ownCode) {
      return jsonError(400, "BAD_REQUEST", "Referral code does not match your account.");
    }

    // 5) Build the invite link server-side from the inviter's own code; never email a
    //    client-supplied URL (would let anyone send arbitrary links from our domain).
    const link = buildReferralLink(appBaseUrl(req), ownCode, inviter);

    if (!getResendClient()) {
      return jsonError(500, "EMAIL_NOT_CONFIGURED", "RESEND_API_KEY is not configured.");
    }

    await sendResendHtmlEmail({
      to: email,
      subject: "You're invited to CELPIP Practice Test",
      html: emailHtml({
        toName: email,
        inviterName: inviter.firstName
          ? `${inviter.firstName} ${inviter.lastName ?? ""}`.trim()
          : "A friend",
        link,
        personalMessage,
      }),
    });

    // Remember the invite by email: if the friend signs up in the Android app
    // (the link opens the app, so no invite cookie), the "user created" webhook
    // still finds it and applies the discount.
    try {
      await rememberEmailInvite({ email, code: ownCode, inviterId: user.id });
    } catch (error) {
      console.error("[send-invite] could not remember the invite", error);
    }

    return NextResponse.json({
      ok: true,
      message: "Invite sent",
      data: { email, link },
    });
  } catch (err: any) {
    console.error("[send-invite] error:", err);
    if (err instanceof z.ZodError) {
      return jsonError(400, "BAD_REQUEST", "Invalid request body.", {
        issues: err.issues,
      });
    }

    return jsonError(
      500,
      "INTERNAL_ERROR",
      err?.message || "Failed to send invite"
    );
  }
}

// Also guard unsupported methods just in case
export async function GET() {
  return jsonError(405, "METHOD_NOT_ALLOWED", "Use POST /send-invite");
}
