import { NextRequest, NextResponse } from "next/server";
import { appPlatformFromUserMetadata } from "@/lib/appClientPlatform";
import { sendSignupConversionEvents } from "@/lib/signupConversions";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { claimReferralForUser, findEmailInvite } from "@/lib/referrals/claimReferral";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WEBHOOK_SECRET =
  process.env.SUPABASE_WEBHOOK_SECRET?.trim() ||
  process.env.SUPABASE_AUTH_WEBHOOK_SECRET?.trim() ||
  process.env.USERS_WEBHOOK_SECRET?.trim();

type SupabaseAuthUserRecord = {
  id?: string;
  email?: string | null;
  created_at?: string;
  raw_user_meta_data?: Record<string, unknown> | null;
  raw_app_meta_data?: Record<string, unknown> | null;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: Record<string, unknown> | null;
};

function verifyWebhookSecret(req: NextRequest): boolean {
  if (!WEBHOOK_SECRET) {
    console.error(
      "[users/webhook] SUPABASE_WEBHOOK_SECRET (or SUPABASE_AUTH_WEBHOOK_SECRET / USERS_WEBHOOK_SECRET) not set"
    );
    return false;
  }
  const auth = req.headers.get("authorization");
  if (auth === `Bearer ${WEBHOOK_SECRET}`) return true;
  const header = req.headers.get("x-webhook-secret");
  return header === WEBHOOK_SECRET;
}

function inferSignupMethodFromRecord(record: SupabaseAuthUserRecord): string {
  const appMeta = record.raw_app_meta_data ?? record.app_metadata ?? {};
  const provider = String(appMeta.provider ?? "").toLowerCase();
  if (provider.includes("google")) return "google";
  const identities = appMeta.providers;
  if (Array.isArray(identities) && identities.length > 0) {
    const first = String(identities[0] ?? "").toLowerCase();
    if (first.includes("google")) return "google";
    return first.replace(/^oauth_/, "").slice(0, 32) || "oauth";
  }
  return "email";
}

function parseSupabaseUserCreated(
  body: Record<string, unknown>
): SupabaseAuthUserRecord | null {
  if (body.type === "user.created" && body.data && typeof body.data === "object") {
    return body.data as SupabaseAuthUserRecord;
  }

  if (body.type === "INSERT" && body.record && typeof body.record === "object") {
    const record = body.record as SupabaseAuthUserRecord;
    if (body.table === "users" || body.schema === "auth") return record;
  }

  if (body.user && typeof body.user === "object") {
    return body.user as SupabaseAuthUserRecord;
  }

  return null;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resolveSignupAppPlatform(
  record: SupabaseAuthUserRecord
): Promise<string> {
  const fromInsert = appPlatformFromUserMetadata(
    record.raw_user_meta_data ?? record.user_metadata
  );
  if (fromInsert) return fromInsert;

  // Native Google (ID token) creates the user without metadata. The Flutter
  // WebView shell then calls updateUser({ app_platform }). Wait and re-read.
  await wait(2000);
  const admin = getSupabaseAdmin();
  const userId = record.id?.trim();
  if (!admin || !userId) return "web";

  const { data } = await admin.auth.admin.getUserById(userId);
  return (
    appPlatformFromUserMetadata(
      (data.user?.user_metadata ?? {}) as Record<string, unknown>
    ) ?? "web"
  );
}

async function handleUserCreated(record: SupabaseAuthUserRecord): Promise<void> {
  const userId = record.id?.trim();
  if (!userId) return;

  const email = record.email?.trim() || null;
  await sendSignupConversionEvents({
    userId,
    email,
    method: inferSignupMethodFromRecord(record),
    appPlatform: await resolveSignupAppPlatform(record),
  });
  await applyInviteOnSignup(record, userId, email);
}

/**
 * Referral discount for sign-ups that never carried the website's invite cookie
 * (e.g. the invite link opened the Android app). Uses a code the client put in
 * the sign-up metadata (`referral_code`), else an emailed invite to this address.
 */
async function applyInviteOnSignup(
  record: SupabaseAuthUserRecord,
  userId: string,
  email: string | null,
): Promise<void> {
  try {
    const meta = (record.raw_user_meta_data ?? record.user_metadata ?? {}) as Record<string, unknown>;
    const fromSignup = typeof meta.referral_code === "string" ? meta.referral_code : null;
    const code = fromSignup || (await findEmailInvite(email));
    if (!code) return;
    const result = await claimReferralForUser({ userId, email, code });
    console.log("[users/webhook] referral on signup", { userId, code, result });
  } catch (error) {
    console.error("[users/webhook] referral on signup failed", error);
  }
}

/** Supabase Auth / DB webhook: GA4 MP `sign_up` + Meta CompleteRegistration. */
export async function POST(req: NextRequest) {
  try {
    if (!verifyWebhookSecret(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const record = parseSupabaseUserCreated(body);
    if (record) {
      await handleUserCreated(record);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[users/webhook] error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
