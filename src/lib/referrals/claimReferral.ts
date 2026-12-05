import "server-only";

/**
 * Attach an invite (referral code) to a NEW user and create their 20% first-payment
 * coupon, without needing the website's invite cookie.
 *
 * The website flow (proxy → /api/referrals/apply-discount + track-signup) only
 * works when the invitee signs up in a browser that still has the invite cookie.
 * Invite links open in the Android app (App Links), where that cookie never
 * exists, so app sign-ups got no discount. This is used by:
 *  - the Supabase "user created" webhook, matching emailed invites by address;
 *  - POST /api/referrals/claim, for the app to send the `ref` from a deep link.
 * Web and app checkout already apply `referralPromotionId` automatically.
 */

import Stripe from "stripe";
import documentsClient, { getDb } from "@/lib/appDocumentsClient";
import { appUserAdmin } from "@/lib/auth/server-auth";
import { ReferralRepository } from "@/repositories/referral.repo";
import { ReferralInvitationRepository } from "@/repositories/referral-invitation.repo";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

export const REFERRAL_CODE_PATTERN = /^REF-[A-Z0-9]{6}$/;
/** Same terms as /api/referrals/apply-discount: 20% off the first payment, 30 days. */
export const REFERRAL_DISCOUNT_PERCENT = 20;
const DISCOUNT_PERCENT = REFERRAL_DISCOUNT_PERCENT;
/** Long enough to decide; the login popup keeps reminding the user meanwhile. */
const DISCOUNT_VALID_MS = 30 * 24 * 60 * 60 * 1000;

/** Emailed invites waiting for the invitee to create an account. */
const PENDING_INVITES = "referral_pending_invites";

export type ClaimResult =
  | { ok: true; discountCode: string; expiresAt: string }
  | { ok: false; reason: string };

function normalizeEmail(email: string | null | undefined): string | null {
  const e = email?.trim().toLowerCase();
  return e && e.includes("@") ? e : null;
}

/** Remember that `email` was invited with `code` (latest invite wins). */
export async function rememberEmailInvite(input: {
  email: string;
  code: string;
  inviterId: string;
}): Promise<void> {
  const email = normalizeEmail(input.email);
  if (!email || !REFERRAL_CODE_PATTERN.test(input.code)) return;
  const db = await getDb();
  await db.collection(PENDING_INVITES).updateOne(
    { email },
    {
      $set: { email, code: input.code, inviterId: input.inviterId, invitedAt: new Date() },
      $setOnInsert: { createdAt: new Date() },
    },
    { upsert: true },
  );
}

/** The code an email address was invited with, if any. */
export async function findEmailInvite(email: string | null | undefined): Promise<string | null> {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const db = await getDb();
  const invite = (await db.collection(PENDING_INVITES).findOne({ email: normalized })) as
    | { code?: string }
    | null;
  return invite?.code && REFERRAL_CODE_PATTERN.test(invite.code) ? invite.code : null;
}

export async function claimReferralForUser(input: {
  userId: string;
  email: string | null | undefined;
  code: string;
}): Promise<ClaimResult> {
  const code = input.code.trim().toUpperCase();
  if (!REFERRAL_CODE_PATTERN.test(code)) return { ok: false, reason: "invalid_code" };

  const referralRepo = new ReferralRepository(documentsClient);
  const referrer = await referralRepo.findOneByCode(code);
  if (!referrer) return { ok: false, reason: "unknown_code" };
  if (referrer.userId === input.userId) return { ok: false, reason: "self_referral" };

  const authAdmin = await appUserAdmin();
  const user = await authAdmin.users.getUser(input.userId);
  const meta = (user.publicMetadata || {}) as Record<string, unknown>;
  // New customers only, once.
  if (meta.hasEverPurchased === true) return { ok: false, reason: "already_purchased" };
  if (meta.referralPromotionId || meta.referralDiscountUsed === true) {
    return { ok: false, reason: "already_has_referral" };
  }

  const referrerUser = await authAdmin.users.getUser(referrer.userId);
  const referrerEmail = referrerUser.emailAddresses?.[0]?.emailAddress ?? "";
  const inviteeEmail = normalizeEmail(input.email) ?? "";

  const expiresAtMs = Date.now() + DISCOUNT_VALID_MS;
  const visibleCode = `REF-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
  const coupon = await stripe.coupons.create({
    name: `Referral Discount - ${code}`,
    percent_off: DISCOUNT_PERCENT,
    duration: "once",
    redeem_by: Math.floor(expiresAtMs / 1000),
    metadata: {
      userId: input.userId,
      visibleCode,
      referralCode: code,
      referrerId: referrer.userId,
      referrerEmail,
      inviteeEmail,
    },
  });
  const promotion = await stripe.promotionCodes.create({
    coupon: coupon.id,
    code: visibleCode,
    max_redemptions: 1,
    metadata: { userId: input.userId, referralCode: code, referrerId: referrer.userId },
  });

  await authAdmin.users.updateUserMetadata(input.userId, {
    publicMetadata: {
      referredBy: referrer.userId,
      referralCode: code,
      referralDiscount: visibleCode,
      referralCouponId: coupon.id,
      referralPromotionId: promotion.id,
      referralDiscountExpiry: new Date(expiresAtMs).toISOString(),
      referralActive: true,
      referralDiscountActive: true,
    },
  });

  // Count the signup for the inviter (same as /api/referrals/track-signup).
  try {
    const invitationRepo = new ReferralInvitationRepository(documentsClient);
    await invitationRepo.ensureIndexes();
    const existing = await invitationRepo.findInvitationByCodeAndInvitee(code, input.userId);
    if (!existing) {
      await invitationRepo.createInvitation({
        inviterId: referrer.userId,
        inviteeId: input.userId,
        referralCode: code,
        status: "pending",
        invitedAt: new Date(),
      });
      const referrerMeta = (referrerUser.publicMetadata || {}) as Record<string, unknown>;
      await authAdmin.users.updateUserMetadata(referrer.userId, {
        publicMetadata: {
          totalInvitees: (Number(referrerMeta.totalInvitees) || 0) + 1,
          lastInviteeDate: new Date().toISOString(),
        },
      });
    }
  } catch (error) {
    // The discount is what matters to the invitee; don't fail the claim on stats.
    console.error("[referral-claim] tracking the signup failed", error);
  }

  return { ok: true, discountCode: visibleCode, expiresAt: new Date(expiresAtMs).toISOString() };
}

/**
 * Checkout safety net: a never-paid user with no referral yet, whose email was
 * invited, gets the invite applied now. Returns refreshed metadata when it did.
 */
export async function claimEmailInviteAtCheckout(input: {
  userId: string;
  email: string | null | undefined;
  metadata: Record<string, unknown>;
}): Promise<Record<string, unknown> | null> {
  const m = input.metadata;
  if (m.hasEverPurchased === true || m.referralPromotionId || m.referralDiscountUsed === true) {
    return null;
  }
  try {
    const code = (typeof m.referralCode === "string" && m.referralCode) || (await findEmailInvite(input.email));
    if (!code) return null;
    const result = await claimReferralForUser({ userId: input.userId, email: input.email, code });
    if (!result.ok) return null;
    const authAdmin = await appUserAdmin();
    const fresh = await authAdmin.users.getUser(input.userId);
    return (fresh.publicMetadata || {}) as Record<string, unknown>;
  } catch (error) {
    console.error("[referral-claim] checkout safety net failed", error);
    return null;
  }
}

export type ReferralOffer = {
  percent: number;
  /** The user's own promo code (applied automatically at checkout). */
  code: string;
  expiresAt: string;
  inviterName: string | null;
};

/**
 * The signed-in user's referral offer, for the login popup. If they don't have
 * one yet but were referred — by an emailed invite to their address, or the
 * invite link they opened (cookie code) — their personal code is created now.
 * Null for users who have paid, already used it, or whose code has expired.
 */
export async function getOrCreateReferralOffer(input: {
  userId: string;
  email: string | null | undefined;
  metadata: Record<string, unknown>;
  linkCode?: string | null;
}): Promise<ReferralOffer | null> {
  let m = input.metadata;
  if (m.hasEverPurchased === true || m.referralDiscountUsed === true) return null;

  if (!m.referralPromotionId) {
    const code =
      (input.linkCode && REFERRAL_CODE_PATTERN.test(input.linkCode) ? input.linkCode : null) ||
      (typeof m.referralCode === "string" && REFERRAL_CODE_PATTERN.test(m.referralCode)
        ? m.referralCode
        : null) ||
      (await findEmailInvite(input.email));
    if (!code) return null;
    const result = await claimReferralForUser({ userId: input.userId, email: input.email, code });
    if (!result.ok) return null;
    const authAdmin = await appUserAdmin();
    m = ((await authAdmin.users.getUser(input.userId)).publicMetadata || {}) as Record<string, unknown>;
  }

  const expiresAt = typeof m.referralDiscountExpiry === "string" ? m.referralDiscountExpiry : null;
  if (!m.referralPromotionId || m.referralDiscountActive === false || m.referralActive === false) {
    return null;
  }
  if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) return null;

  let inviterName: string | null = null;
  if (typeof m.referredBy === "string") {
    try {
      const inviter = await (await appUserAdmin()).users.getUser(m.referredBy);
      inviterName = inviter.firstName?.trim() || null;
    } catch {
      inviterName = null;
    }
  }
  return {
    percent: REFERRAL_DISCOUNT_PERCENT,
    code: typeof m.referralDiscount === "string" ? m.referralDiscount : "",
    expiresAt: expiresAt ?? "",
    inviterName,
  };
}
