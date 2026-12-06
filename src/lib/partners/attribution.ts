import "server-only";

/**
 * Who referred a user. The last partner link clicked holds the spot until the
 * first payment; the code on the first payment wins and is then locked.
 */

import { getDb } from "@/lib/appDocumentsClient";
import { normalizePartnerCode } from "@/lib/partners/constants";
import {
  collections,
  findActivePartnerByCode,
  findPartnerById,
  findReferral,
  type Partner,
  type PartnerReferral,
} from "@/lib/partners/store";

/** True when the user has made any payment (Stripe checkout or a purchase flag). */
export async function userHasPaid(
  userId: string,
  metadata?: Record<string, unknown> | null,
): Promise<boolean> {
  if (metadata?.hasEverPurchased === true) return true;
  const db = await getDb();
  const paid = await db
    .collection("checkouts")
    .findOne({ userId, status: "complete" }, { projection: { _id: 1 } });
  return Boolean(paid);
}

/**
 * Save `partner` as the user's referrer. `force` (a code typed at Stripe on the
 * first payment) replaces an earlier link; never after the first payment.
 */
export async function attributeUserToPartner(input: {
  userId: string;
  partner: Partner;
  source: "link" | "code";
  force?: boolean;
}): Promise<PartnerReferral | null> {
  const { referrals } = await collections();
  const existing = await findReferral(input.userId);
  if (existing?.firstPaidAt) return existing; // locked
  if (existing && !input.force) return existing;
  if (input.partner.userId === input.userId) return existing; // a partner can't refer themselves

  const doc: PartnerReferral = {
    userId: input.userId,
    partnerId: input.partner.id,
    referredAt: new Date(),
    source: input.source,
    firstPaidAt: null,
    referredSubscriptionId: null,
    subscriptionStatus: null,
  };
  await referrals.updateOne({ userId: input.userId }, { $set: doc }, { upsert: true });
  return doc;
}

/**
 * Link click (cookie) for a signed-in user: only if they have no referrer yet
 * and have never paid. Returns the partner the user is now referred by, if any.
 */
export async function attributeFromLinkCookie(input: {
  userId: string;
  cookieCode: string | null | undefined;
  metadata?: Record<string, unknown> | null;
}): Promise<void> {
  const code = normalizePartnerCode(input.cookieCode);
  if (!code) return;
  const existing = await findReferral(input.userId);
  if (existing) return;
  const partner = await findActivePartnerByCode(code);
  if (!partner) return;
  if (await userHasPaid(input.userId, input.metadata)) return;
  await attributeUserToPartner({ userId: input.userId, partner, source: "link" });
}

export type PartnerOffer = {
  partner: Pick<Partner, "id" | "name" | "code" | "stripePromotionCodeId">;
};

/**
 * The partner offer for a signed-in user: referred, partner active, never paid.
 * Applies a pending link cookie first. Null otherwise.
 */
export async function partnerOfferForUser(input: {
  userId: string;
  metadata?: Record<string, unknown> | null;
  cookieCode?: string | null;
}): Promise<PartnerOffer | null> {
  await attributeFromLinkCookie({
    userId: input.userId,
    cookieCode: input.cookieCode,
    metadata: input.metadata,
  });
  const referral = await findReferral(input.userId);
  if (!referral || referral.firstPaidAt) return null;
  if (await userHasPaid(input.userId, input.metadata)) return null;
  const partner = await findPartnerById(referral.partnerId);
  if (!partner || partner.status !== "active") return null;
  return {
    partner: {
      id: partner.id,
      name: partner.name,
      code: partner.code,
      stripePromotionCodeId: partner.stripePromotionCodeId,
    },
  };
}

/** Offer shown to a signed-out visitor holding a partner link cookie. */
export async function partnerOfferForCookie(
  cookieCode: string | null | undefined,
): Promise<PartnerOffer | null> {
  const partner = await findActivePartnerByCode(normalizePartnerCode(cookieCode));
  if (!partner) return null;
  return {
    partner: {
      id: partner.id,
      name: partner.name,
      code: partner.code,
      stripePromotionCodeId: partner.stripePromotionCodeId,
    },
  };
}
